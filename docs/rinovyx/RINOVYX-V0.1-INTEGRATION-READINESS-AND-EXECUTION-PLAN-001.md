# RINOVYX V0.1 Integration Readiness and Execution Plan

**Document ID:** RVX-INT-001  
**Revision:** 0.1.0  
**Status:** WORKING AUDIT — NOT A RELEASE APPROVAL  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Audit date:** 2026-12-10

## 1. Purpose and release boundary

This document consolidates the currently open RINOVYX V0.1 work into one dependency-aware execution plan. It is intended to prevent parallel draft branches from being merged or deployed in an order that violates Founder decisions, duplicates migrations, or claims capabilities that are not operational.

The private demo branch remains isolated. The demo may use clearly labelled local/sample data and deterministic local previews. It must not silently activate production APIs, customer persistence, payment collection, external AI, finance workers, or paid entitlements.

No merge to `main`, production migration, live payment, provider credential, customer onboarding, public release, or production activation is authorized by this document.

## 2. Authoritative Founder decisions and product baseline

The following are the current V0.1 policy references and supersede older draft copy where they conflict:

- **Plan catalog version:** `2026-12-10.2`.
- **Free:** 0–3 simultaneously active products; free.
- **Base:** 4–30; 448,500 toman/month.
- **Professional:** 31–100; 1,048,500 toman/month.
- **Commercial:** 101–300; 2,235,000 toman/month.
- **Enterprise:** 301–1,000; custom quote.
- **Special:** above 1,000; custom quote.
- No free trial in the current V0.1 catalog. Paid offers remain draft/non-purchasable until billing, entitlements, legal review and separate activation approval are complete.
- Product image upload is not unlimited free service; AI image processing is a future paid capability, with no free AI credits.
- **DEC-FIN-01:** commission eligibility is limited to fulfilled, auditable campaign-attributed orders; organic/unattributed sales are excluded.
- **DEC-FIN-02:** commission basis is net merchandise amount actually collected, excluding separately identified tax/shipping and subtracting discounts. An opaque order total is insufficient.
- **DEC-FIN-03/04:** refunds and chargebacks use linked immutable adjustments; commission agreements are versioned, accepted and effective-dated; missing/invalid rate means fail closed.
- **DEC-FIN-05:** 7-day trial policy scope, explicit renewal consent, 7-day grace, no automatic trial-to-paid conversion, paid-through access after cancellation, preserve data after expiry. Unspecified details remain open.
- **DEC-FIN-07/08:** finite AI credits; reserve before handoff; model-aware measured usage; ambiguous outcomes remain UNKNOWN_OUTCOME; no blind retry or duplicate charge.
- **DEC-FIN-09:** 24-hour due clock starts from immutable database-owned seller customer-payment receipt time. After expiry use notice and manual finance review; no automatic store suspension in V0.1. Disputed amounts are protected; only trusted finance verification settles payment. Any future restriction needs a separate Founder decision and operational authorization.
- **DEC-FIN-10:** IRR is canonical accounting currency, toman is display denomination with exact 10:1 conversion; written Iranian legal/accounting review is required before commercial publication or financial activation. RINOVYX does not hold/escrow/split/payout store sale proceeds in V0.1.

The Founder-approved policy/architecture decisions do not, by themselves, authorize implementation, database migration, provider connection, billing, worker activation, publication, merge, release or deployment.

## 3. Current private demo branch

Branch: `feature/rinovyx-private-demo-panel-v0-1`  
PR: #178  
Base: `feature/rinovyx-ofg-02-calculation-engine`

PR #178 base is `feature/rinovyx-ofg-02-calculation-engine`, whose current head is `69a69fc1159db6124017a46d76ac8e0943589101`; the PR's merge base is `aec04428f91de984d9ace61f1b3c29b57c32abdc`. This base already descends from PR #163 head `4bdc889671ea50de7f52c44bdd6e1557e67e37e3` (464 commits ahead, 0 behind); do not blindly retarget it to #163. The OFG-02 branch itself has no associated open PR in the repository review. It includes order-financial migrations 047 (snapshots), 048 (evidence), and 049 (consumer provenance), plus calculation/evidence orchestration and API changes. The OFG-02 progress report cites a 49/49 synthetic run on older commit `ba218aa9494f7596f72fc55efe21baef41452b8c`; the current PR base is 73 commits later and includes code changes to migrations 048/049, order/commission APIs, orchestration ports and tests. No exact-base workflow run was found for the OFG-02 code base at `aec04428f91de984d9ace61f1b3c29b57c32abdc`; the later base commits through `69a69fc1159db6124017a46d76ac8e0943589101` only updated documentation. The PR #178 head is now 66 commits ahead and 3 commits behind the updated base; those three base commits align the pricing/entitlement/route-feature documents to catalog `2026-12-10.2` and must be incorporated before final handoff. PR #178's own Node 22 typecheck/build/HTTP/full unit/API workflow passed, but it does not replace the missing exact-base PostgreSQL migration/RLS integration evidence. A separate persistence-authorization request exists; do not run the OFG-02 PostgreSQL migration workflow until the Founder authorization boundary is satisfied. **Authorization drift:** the OFG-02 persistence authorization request still states `PENDING FOUNDER APPROVAL — NO MIGRATION OR DATABASE ACTION TAKEN` and proposes migration 048, but the current branch contains migration files 048 and 049 plus a PostgreSQL workflow that applies the migration chain. These files are not evidence of database application, but their presence conflicts with the request's recorded scope/status. Treat both migrations and the workflow as blocked draft artifacts; do not execute them, alter RLS/grants, or run the PostgreSQL workflow until the Founder explicitly reconciles and authorizes this exact scope. The final handoff must resolve this base and migration graph before deployment.

Current work includes a private multilingual dashboard, sample product catalogue, opportunity/order previews, local plan preview, local sales-reply draft, local campaign planner (objective/channel/format/date), sample content calendar, deterministic caption/CTA drafts, keyword-based local sales-message topic inference, private session login, and a scoped PWA shell.

### Verified issues and remediation

1. The inline demo script previously contained literal escaped line separators between statements. The route test caught the syntax error. The separators were corrected in commit `80f85fc6100de89e6fc4845f5e6bea56b0b4812b`.
2. The service worker previously cached the authenticated `/demo` HTML and served it as an offline fallback. This could reopen the private page without a fresh server-side session check. The worker was changed to cache only the manifest and icon, and the route test now asserts that the authenticated document is never cached. Commits: `718faccfd234804d9dd2887fc821e5a9645fc8f1` and `5973654edade4365ad60a9277eb16d720437144e`.
3. Private demo verification workflow #39 passed on commit `5973654edade4365ad60a9277eb16d720437144e`. Campaign planner and sales-message topic-inference changes passed exact-head workflow #45 (run ID `48531698426`) on code commit `d61bf60a9ffee762c0f03955dd15471c1919642d`; Node 22 install, typecheck, compile, HTTP route/security checks and the full unit/API suite all passed.
4. Render service `rinovyx-private-demo-v01` is configured with auto-deploy off. The latest observed live deployment was commit `9ce97d30cb00e4242ded456b1f9286caa4f85e4f`; subsequent security fixes have not been transferred to Render. Keep the deployment unchanged until the consolidated staging handoff.
5. The demo is not a real backend integration. Product, opportunity, order, plan and both agent interactions remain local/sample-only. The campaign planner does not publish, send, call social APIs or invent stock/shipping/discount claims.

## 4. Dependency graph and integration blockers

### A. Seller runtime and suspension policy

- PR #163 is the broad V0.1 seller workflow/runtime base. Its current head `4bdc889671ea50de7f52c44bdd6e1557e67e37e3` passed CI 9/9 after rerunning the previously cancelled macOS Node 24 job; Browser E2E #1092 also passed.
- PR #164 adds a manual suspension guard across commercial write paths. Its CI passed, but its head is 208 commits behind the current PR #163 base and GitHub reports it non-mergeable. Rebase/rebuild it on the current #163 head and rerun exact-head tests before integrating.
- PR #165 adds a calendar-day settlement-close and automatic-suspension worker. DEC-FIN-09 supersedes both the automatic restriction and the calendar-day due rule: no automatic suspension in V0.1, and the due time is immutable `received_at + 24h`. After expiry, use notice and manual independent-finance review. PR #165's R0.4 document now records this boundary, but worker/migrations 040/041 remain superseded draft artifacts and must be removed/replaced before integration. PR #173 disables both tenant-owner suspension start and reactivation with `independent_finance_review_required`; a separate platform-finance restriction/release workflow is not implemented. Do not execute or activate the old worker.
- PRs #169 and #170 are stacked on the automatic-suspension branch. Their base must be reconciled so the V0.1 chain does not inherit automatic suspension accidentally. PR #169 has no exact-head CI run observed. PR #170's help page and assertion were corrected on head `af151367615919ca9be7898f67d04c0826a88442`; exact-head CI run #5131 passed 9/9 jobs (PostgreSQL RLS, Keycloak, dependency audit and Ubuntu/Windows/macOS Node 22/24). No separate exact-head Browser E2E run is recorded.
- PR #171 enforces the 3-active-product free limit. Its prior exact-head CI passed, but after the help-center base advanced to `af151367615919ca9be7898f67d04c0826a88442`, the branch is now 3 commits behind and GitHub reports it non-mergeable; rebase and rerun PostgreSQL capacity/concurrency integration before downstream work is integrated.

### B. Product taxonomy, checkout, media and Android

- PR #172 architecture documentation was corrected to Free 3 active products and the current six-plan catalog, and clarified that image storage is not unlimited free storage. Its branch is 8 commits behind the current #171 base and must be rebased after #171 is reconciled.
- PR #173 adds category taxonomy and commission policy. The previous pre-discount calculation path was removed; the assessment endpoint now fails closed with `commission_assessment_evidence_not_ready` until verified buyer receipt, immutable OFG-02 financial snapshots and an accepted/effective per-store agreement are integrated. Gross item line totals are not treated as a commission basis; any non-zero discount requires verified item/category allocation. Migration 044 now seeds only the eight approved rates: apparel 7%, jewelry/accessories 7%, handicrafts/art 7%, beauty/personal care 6%, home/kitchen/decor 6%, toys/kids 6%, books/stationery 6%, and food/grocery 5%. Tools/equipment/parts and all other categories remain unconfigured and fail closed. Migration 045 is renamed and documented as net-merchandise basis. The branch remains 8 commits behind #171 and requires rebase plus exact-head CI before integration.
- PR #174 adds seller payment destinations and buyer checkout foundations using migrations 046–047. Migration 047 collides with OFG-02 base migration 047 (order financial snapshots). Migration 046 was structurally repaired to one valid up/down block, and direct tenant-app grants on buyer checkout/receipt/review tables were removed; seller application access is now limited to seller payment instructions, with a PostgreSQL privilege regression test added. Buyer preview/order placement and finance receipt review remain incomplete. The PR #174/#175 branches must rebase onto the latest PR #173 to inherit the current 3-product cap, commission evidence gate and DEC-FIN-09 suspension restrictions. Public store identity, purchasability/stock and complete financial snapshots are prerequisites. Buyer-facing shipping charge is zero in V0.1 and must be explicitly policy-sourced, never defaulted from unknown data. RINOVYX must not expose buyer contact details or offer direct buyer/seller messaging; a privacy-preserving delivery/address handoff is unresolved. Direct transfer to the seller's bank may reveal payer identity in bank records, so strict anonymity cannot be promised without a masked payment intermediary and an explicit Founder decision.
- PR #175 adds private media and buyer receipt evidence foundations (migrations 048–050). Its migration 048 overlaps with OFG-02 base migration 048 (order financial evidence), and migrations 049/050 must be reconciled with the complete chain. The filesystem adapter is opt-in and no durable media volume/ClamAV service is configured for the current demo; missing dependencies intentionally return 503. Before activation, complete private durable storage, ClamAV health/signature freshness, encryption/backup/access controls, full image decode/normalization, dimension/pixel ceilings, EXIF stripping, decompression-bomb protection, per-tenant quotas, retention/deletion, orphan cleanup and restore tests. Receipt review must remain independent-finance-only with fresh MFA.
- Buyer receipt review currently records the platform review time but not the verified bank-transfer event time. Before any commission assessment or settlement timer is enabled, persist immutable `received_at` from independent finance review of bank evidence; derive `settlement_due_at = received_at + 24 hours` (not calendar midnight), reject future/pre-checkout timestamps and append the value to the audit trail. The current buyer checkout and OFG-02 snapshot schemas do not yet implement this; keep settlement timers and restrictions disabled.
- PR #176 is a local Android shell, not the integrated authenticated Android client. It still needs reproducible CI build, artifact verification, device install/update compatibility, backend authentication/sync and a separate signed-release process. Never put the release keystore or passwords in GitHub.

### C. Subscription and payments

- PR #177 is the hybrid revenue policy/design layer. Older price anchors and draft plan names in its history are superseded by catalog `2026-12-10.2`.
- PR #179 and PR #180 are overlapping ZarinPal/subscription branches. Their ZarinPal client, offer catalog and corresponding tests are byte-identical; PR #180 adds the verification adapter and payment-attempt repository, making it the more complete candidate superset. Keep one canonical implementation path and do not merge both independently. After the #177 documentation update, PR #179 and #180 are each 3 commits behind their base and must be rebased before exact-head CI.
- PR #180 adds migration 047 for subscription/invoice/payment-attempt/provider-event records, which also collides with OFG-02 base migration 047 and PR #174 migration 047. Checkout/callback routes, invoice issuance, atomic evidence consumption, signed return-token tenant resolution and real PostgreSQL/RLS integration validation remain incomplete.
- The migration collision spans the stacks: PR #173 uses 043–045; PR #174 uses 046–047; OFG-02 base uses 047–049; PR #175 uses 048–050; PR #180 uses 047. In particular, 047 is shared by PR #174, OFG-02 and PR #180, while 048/049 are shared by OFG-02 and PR #175. Produce one unique sequential chain after dependency review before any database validation.

Provisional numbering candidate only (not applied): keep PR #173 at 043–045; keep PR #174 checkout/evidence base at 046; place OFG-02 snapshots/evidence/provenance at 047–049 only after its separate authorization; move PR #174 buyer-capability status to 050; move PR #175 product images/receipt-upload extension/finance review to 051–053; move PR #180 subscription billing to 054. This preserves the observed dependencies (PR #175 receipt upload extends the PR #174 receipt table) while avoiding duplicate numbers. Confirm every FK/function dependency and migration-runner ordering before changing filenames or executing anything. Reconcile the complete migration graph and assign unique sequential numbers after the selected base before any integration or database validation.
- No provider credentials, live checkout, payment collection, refund execution, subscription activation or production migration is authorized.

### D. AI and marketing

- PR #167's optional external model adapter is not production/pilot-ready: provider-specific tokenizer correctness, controlled egress/connected-peer validation, durable tenant usage/spend accounting and independent activation gates remain open.
- PR #168 defines the durable AI usage/spend ledger but is documentation-only. It is a prerequisite before any external model provider or billable AI execution.
- V0.1 marketing and sales assistance should remain deterministic/local by default: templates, rules, product facts and seller review. No external AI spend, auto-publishing or automatic customer messaging.
- The private demo should add a local campaign planner/content calendar, objective/channel/format selection, product-linked caption and CTA drafts, and explicit no-publish/no-API messaging. Generated copy must not invent stock, shipping, discount, delivery or product claims.

## 5. Required integration sequence

The following order is dependency-aware; a step is complete only after exact-head code review, tests and evidence are recorded.

- [ ] **Wave 0 — Policy reconciliation:** update PR descriptions/docs that conflict with DEC-FIN-01/02/09 and the approved plan catalog; record superseded drafts.
- [ ] **Wave 1 — Runtime base:** review PR #163 and #164; confirm authentication, tenant isolation, role boundaries, security middleware, startup readiness and full CI.
- [ ] **Wave 1A — OFG-02 base and authorization reconciliation:** review the 73-commit delta since the last 49/49 synthetic verification; obtain exact-head calculation/typecheck/build evidence; reconcile the pending persistence-authorization request against the existing draft migrations 048/049; resolve the 047–049 chain. Do not run the disposable PostgreSQL migration/RLS workflow or modify persistence/RLS until the Founder explicitly authorizes the exact bounded scope. No production database action is included.
- [ ] **Wave 2 — Settlement policy-safe path:** retain auditable settlement calculations and manual review; remove automatic suspension from V0.1 and prove disputes/UNKNOWN_OUTCOME cannot trigger restriction.
- [ ] **Wave 3 — Help and capacity:** reconcile #169/#170/#171, resolve merge conflicts, verify 3-product server/database enforcement and exact-head PostgreSQL tests.
- [ ] **Wave 4 — Product and buyer evidence:** correct #172/#173; complete public store identity, product purchasability/stock and immutable order snapshots; then finish buyer disclosure, receipt upload, malware scan and independent finance review.
- [ ] **Wave 5 — Private media:** complete image safety and durable private storage acceptance before enabling upload in a hosted environment.
- [ ] **Wave 6 — Android:** verify reproducible APK artifact, install/update compatibility and authenticated API integration before any signed release.
- [ ] **Wave 7 — Subscription:** reconcile #177/#179/#180, resolve migration collisions, complete invoice issuance, signed callback token, idempotent verification, tenant/RLS integration tests and legal gates. Keep paid offers non-purchasable until all acceptance gates pass.
- [ ] **Wave 8 — AI and agent integration:** PR #161's local-first marketing-agent backend is already merged into the security-foundation ancestry and exposes authenticated campaign-planning/draft and sales-reply suggestion routes. PR #178 currently has local-only UI previews and does not call those APIs. Its HTTP Basic demo session is not an authenticated tenant principal; do not invent a tenant context or bypass the API's tenant authorization. First establish an isolated demo tenant/session or a reviewed demo-only adapter. Then connect the controls to `/api/marketing/agent/plan`, `/api/marketing/campaigns/:campaignId/generate-draft` and `/api/sales/assistant/reply-suggestion`; retain seller review and prohibit automatic publishing/sending. Complete durable usage/spend ledger, tokenizer and egress controls before any external provider. Keep external AI disabled.
- [ ] **Wave 9 — Demo handoff:** finish the connected marketing/sales flows and remaining demo paths, run complete exact-head CI and security checks, update PR #178 evidence, then perform one controlled private Render deployment of the consolidated demo branch.

## 6. Release acceptance checklist

- [ ] One reconciled source of truth for plan catalog, category commission rates, order financial components and settlement policy.
- [ ] No automatic suspension in V0.1; no dispute/UNKNOWN_OUTCOME state can be silently settled or restricted.
- [ ] Tenant isolation, permissions, RLS, CSRF, session handling, rate limits, upload boundaries and append-only financial history pass negative and integration tests.
- [ ] All migration numbers are unique and sequential after the final dependency graph is selected; no production database has been touched.
- [ ] All exact-head CI workflows pass; no stale run is presented as evidence for a newer commit.
- [ ] Buyer disclosure, receipt submission, independent review, order fulfilment and commission gates are separate and auditable.
- [ ] No unknown financial value is defaulted to zero; incomplete evidence cannot produce a complete financial snapshot.
- [ ] Private image storage, malware scanning, retention, backups and image normalization are verified before hosted upload activation.
- [ ] Android artifact, device install/update path and authenticated sync are verified before release signing.
- [ ] External AI remains disabled until durable spend accounting and safe egress are verified.
- [ ] Legal/accounting review and all Founder operational approvals are recorded before commercial activation.
- [ ] Private demo remains isolated from production, protected by server-side authentication, and does not cache authenticated pages offline.

## 7. Operating rule

Continue safe documentation, local demo work, tests and non-production implementation in the designated draft branches. Do not merge stacked PRs out of order. Do not treat a green test run as permission to deploy, migrate, bill, connect a provider or release. Record exact commit SHAs and exact-head CI evidence for every gate.

## Security and integration deep-review addendum — 2026-12-10
- PR #174/#175 buyer checkout migration 046 now has one valid up/down block, no duplicate capability-token index, a partial unique clean-receipt deduplication index required by migration 049's ON CONFLICT clause, and no direct tenant-app privileges on buyer checkout/receipt/review PII tables.
- PR #175 media migration 048 no longer creates or drops the pre-existing tenant/product unique constraint; its rollback must not remove schema owned by an earlier migration.
- PR #175 strict TypeScript fixes: optional media dependency is passed only when defined; product-image router imports the private media-store type; Readable is imported as a runtime value.
- Finance access now requires fresh MFA for buyer payment instruction and receipt PII reads as well as verify/reject. Receipt queue reads and seller payment-instruction queue reads write privileged-access audit events. Receipt content is returned as a private, no-store, sandboxed attachment.
- Regression coverage added for route inventory, tenant-role buyer PII privileges, receipt deduplication index, fresh-MFA queue reads and receipt attachment response headers. Exact-head CI/Browser E2E must complete after the latest commits.
- Buyer checkout issuance remains absent. The existing public capability router supports only checkout status and receipt submission; a seller-side capability issuance endpoint, authoritative order/financial snapshot, immutable buyer disclosure acknowledgement and delivery privacy flow remain prerequisites.
- Private image and receipt uploads remain fail-closed until durable storage, scanner health/signature freshness, full decoding/normalization, image dimensions/pixel ceilings, EXIF removal, quotas, retention/deletion, orphan reconciliation and backup/restore are proven.

## Exact-head readiness snapshot — 2026-12-10
| PR | Current head | CI / Browser status | Integration disposition |
|---|---|---|---|
| #173 product taxonomy / commission policy | `ee3f5ca4fc89146af3f8f5f035e3d4bc5750ae07` | CI 9/9 passed; Browser E2E passed | Draft; rebase/dependency integration still required |
| #174 buyer payment destination / checkout foundations | `4b42cd613c59662be856e33e2552d3b369a2d567` | CI 9/9 passed; Browser E2E passed | Draft; checkout issuance and migration reconciliation still required |
| #175 private media / buyer receipt review | `5e43574f687e6316b242ee1476aa6a8e8df19432` | CI 9/9 passed; Browser E2E passed | Draft; durable media/scanner/normalization/quota/retention gates remain |
| #177 hybrid revenue / catalog docs | `c7f6ab093f926425d10f1df61841e370bb15dc75` | CI 9/9 passed; Browser E2E passed | Draft; current catalog supersession addenda added |
| #178 private demo panel | code verified at `d61bf60a9ffee762c0f03955dd15471c1919642d`; current docs-only head advances separately | Private demo workflow #45 passed; comparison confirms 31 intervening commits changed only documentation, not demo/runtime/test source. Full PostgreSQL/RLS workflow intentionally not triggered pending OFG-02 authorization | Draft; no further Render deploy until one-time handoff |
| #179 ZarinPal client foundation | `f0a9575744bf78f779c5eb2ae1700f81ac253e60` | Browser E2E passed; CI macOS Node 22 still pending at last check | Comparison branch only; do not merge with #180 |
| #180 ZarinPal verification adapter | `3c9e597aba703456bd4452d12bab7c6e0311044b` | CI 9/9 passed; Browser E2E passed | Preferred ZarinPal superset; financial-state privilege and callback gates remain |

Passing CI validates only the tested draft source. It does not resolve migration numbering, founder authorization, missing checkout/callback integration, legal/operational payment gates, or media provisioning. No PR is merged, no production database was changed, and no new Render deployment is authorized by this readiness snapshot.

## Subscription payment security blocker — 2026-12-10
PR #180 now has a signed return-token contract at `docs/architecture/RINOVYX-ZARINPAL-SIGNED-RETURN-TOKEN-CONTRACT-001.md`. Deep review of migration 047 found `infinyx_app` direct INSERT/UPDATE paths that can create or set active subscriptions, paid invoices, verified payment attempts and verified payment events without server-side provider proof. These privileges must be restricted to pending/draft creation and a separate signed-evidence verifier boundary. Do not mount the callback, issue invoices, activate subscriptions or connect a provider until negative PostgreSQL tests prove the application role cannot forge any paid/verified/active state.


## Migration chain reconciliation
The provisional unique migration sequence and dependency order are documented in `docs/rinovyx/RINOVYX-V0.1-MIGRATION-CHAIN-RECONCILIATION-001.md`. The sequence is planning only; no migration was renumbered or executed. Founder approval is required before any persistent database action.
## Branch ancestry audit — 2026-12-10
| PR | Ahead / behind base | Status | Required action |
|---|---:|---|---|
| #173 | 75 / 8 | Diverged | Rebase onto latest free-capacity base |
| #174 | 95 / 36 | Diverged | Rebase onto exact #173 head |
| #175 | 131 / 44 | Diverged | Rebase onto exact #174 + reconciled OFG-02 chain |
| #177 | 337 / 0 | Ahead | No ancestry rebase currently required |
| #180 | 27 / 10 | Diverged | Rebase onto exact #177 head |
| #178 | 90 / 3 | Diverged | Rebase onto OFG-02 base; catalog docs were content-synced but ancestry is still behind |

File-level copying of selected policy/docs does not replace a real Git rebase. Do not merge diverged PRs. Resolve conflicts in dependency order, then rerun exact-head CI, Browser E2E and disposable PostgreSQL/RLS validation. No merge or deployment is authorized by this audit.

## Media scanner attestation blocker — 2026-12-10
PR #175 currently grants `infinyx_app` EXECUTE on SECURITY DEFINER functions that transition product-image scan state and record clean buyer receipts. Those functions accept clean metadata without a database-verifiable scanner attestation. Direct app-role calls can bypass the ClamAV path. Upload activation therefore additionally requires an isolated scanner/verifier executor or signed scanner attestation verified by the database, plus PostgreSQL tests proving the app role cannot mark product media clean or record clean receipts directly.
