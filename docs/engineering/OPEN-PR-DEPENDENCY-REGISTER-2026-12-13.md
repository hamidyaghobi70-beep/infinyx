# RINOVYX Open Pull Request Dependency Register

**Snapshot:** 2026-12-13  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Purpose:** Make the active RINOVYX delivery path understandable without treating every open PR as one merge queue.

This register records relationships visible in GitHub metadata at the snapshot date. It is not a merge plan and does not authorize closing, deleting, retargeting, rebasing, or merging any PR. Refresh head/base SHAs and CI before acting.

## 1. Active V1 delivery line

The current V1 implementation branch observed in the repository is `feat/rinovyx-v1-complete-pilot-20261212`. PR #212 is the main integration proposal from that branch into `integration/rinovyx-v1-pilot-product-and-agent-20261212`. The integration branch itself is PR #201, based on the earlier `feature/rinovyx-private-demo-panel-v0-1` line.

This creates a meaningful ancestry chain, not three interchangeable targets:

```text
feature/rinovyx-private-demo-panel-v0-1
  └─ PR #201 → integration/rinovyx-v1-pilot-product-and-agent-20261212
       └─ PR #212 ← feat/rinovyx-v1-complete-pilot-20261212
```

Do not retarget #212 to `main` as a cleanup shortcut. The intended integration boundary and the default branch serve different purposes. Before any integration, compare the exact current heads, confirm required commits are present, and run the full validation suite on the resulting candidate.

## 2. Focused V1 remediation and documentation PRs

The following open PRs were observed targeting `feat/rinovyx-v1-complete-pilot-20261212`:

| PR | Scope | Head branch | Review state at snapshot |
|---|---|---|---|
| #220 | V1 public API and CI validation remediation | `fix/rinovyx-engineering-remediation-20261213` | Draft |
| #221 | Buyer contact PII access and cache controls | `fix/rinovyx-buyer-contact-access-controls-20261213` | Draft |
| #222 | Private runtime environment template and operations guide | `fix/rinovyx-staging-env-template-20261213` | Draft |
| #223 | Browser E2E workflow and mobile UI correction | `fix/rinovyx-browser-e2e-v1-triggers-20261213` | Draft |
| #224 | RINOVYX engineering README and documentation index | `docs/rinovyx-v1-engineering-readme-20261213` | Draft |
| #225 | npm package and lockfile identity | `chore/rinovyx-package-identity-v1-20261213` | Draft |
| #226 | Contribution and security reporting standards | `chore/rinovyx-repository-governance-20261213` | Draft |
| #227 | Repository branch and PR lifecycle standard | `docs/rinovyx-repository-lifecycle-20261213` | Draft |

These are isolated proposals. Several have exact-head CI evidence recorded in their PR descriptions or the repository audit, but this register does not independently revalidate those runs. PR #227 was created after the initial audit; its CI had not yet appeared in the connector's workflow-run query at this snapshot.

Suggested review order (not merge authorization):
1. #220 security/API remediation — inspect its exact changed files and tests first.
2. #221 PII access controls — review security behavior and migration compatibility.
3. #222 operations configuration — verify no secret values or unsafe defaults.
4. #223 browser E2E — confirm both push and pull-request filters on the intended V1 line.
5. #224 README and docs index — ensure links and claims match the current implementation.
6. #225 package identity — verify package manifest and lockfile consistency.
7. #226 contribution/security policy — legal license decision remains separate and owner-controlled.
8. #227 repository lifecycle — use as the governance standard after review.

Do not merge these independently if one PR's assumptions or tests depend on another. Recompute the dependency order from changed files and exact SHAs at review time.

## 3. Other RINOVYX PR groups that must not be silently discarded

### Older V1 / private-demo product chain

- #178 — private multilingual demo panel; based on the OFG calculation-engine line.
- #163 — V0.1 product completion; based on the integrated security foundation.
- #164–#177 — a sequence of suspension, growth, AI, revenue, taxonomy, checkout, image-upload, mobile, and product-capacity proposals. Many form a base chain rather than independent branches.
- #188–#195 — pilot plan, payment-evidence separation, migration manifest, capacity, migration validation and migration-ledger test proposals.
- #197–#199 — referral attribution, agent-governance pilot and repository hygiene proposals.
- #202 and #209 — mediated-commerce contract and commission policy documentation, both based on the V1 integration branch.

These branches may contain unique product decisions or implementation not yet carried into the active V1 tree. Treat them as **dependency or owner-confirmation-required** until a commit/tree comparison proves otherwise.

### Core Engine / security line

PR #143 and its related Core Engine PRs target a separate release/integration history. They are not part of the RINOVYX V1 product PR chain simply because the repository contains both projects' history. Keep their review, tests and integration boundaries distinct. Do not close or merge Core Engine PRs as part of RINOVYX cleanup.

### Main-targeted governance and architecture proposals

PRs #200 and #215 target `main`; several older architecture/governance PRs also target `main` or earlier documentation branches. Their base is not the active V1 branch. Review them for whether their documents are current, superseded, or intentionally historical; do not merge them into V1 by default.

## 4. Branch inventory interpretation

The repository branch search returned a large inventory (the repository audit recorded 281 branches on 2026-12-13). Prefixes such as `docs/`, `fix/`, `feat/`, `integration/`, `release/`, `audit/`, and `test/` are useful hints, not lifecycle proof.

A branch can be deleted only after all of the following are verified:
- no open PR uses it as head or base;
- no other branch or PR depends on its commits;
- its unique commits are either preserved in an accepted target or explicitly abandoned by the owner;
- no audit, release, rollback, or review handoff relies on it;
- the repository owner explicitly approves deletion.

The large branch count is a maintainability problem, but deleting history without ancestry and dependency analysis is a greater engineering risk.

## 5. Required next maintenance actions

1. Fetch all open PR pages and current branch heads; this document is a snapshot, not a live dashboard.
2. For each open PR, capture head SHA, base SHA, changed paths, unique commits, merge-base, CI checks and downstream dependencies.
3. Identify PR chains that are already merged or whose unique commits are present in the intended target.
4. Mark superseded candidates only after comparing commit ancestry and file trees.
5. Produce a separate owner-decision list for closure/deletion candidates.
6. Keep active V1, Core Engine, old private-demo, and main-targeted documentation lines distinct until a deliberate integration decision is recorded.

## 6. Non-claims

This register does not claim that all open PRs are useful, all are obsolete, or all have been fully reviewed. It does not certify the repository as production-ready. It does not authorize any destructive repository action. The purpose is traceability: preserve valuable work, make the current delivery path explicit, and ensure every cleanup decision has evidence.


## 7. Confirmed changed-file collision review

A paginated changed-file comparison was performed for the active V1 PR set. The following overlaps are concrete and must be reconciled before integration:

| PR pair | Shared path(s) | Risk | Required handling |
|---|---|---|---|
| #220, #221 and #222 | `.github/workflows/ci.yml` | #220 and #222 both add the active V1 base to `pull_request.branches`; #221 adds it to `push.branches`. These branch-filter edits are complementary, not a duplicate-entry collision. However, #220 sets the historical migration count to 79 while #221 sets it to 80; the combined ledger must use 80 after retaining one 082 and migration 083. | Preserve one active-V1 entry in each relevant event filter; use expected migration count 80 and validate on the combined head. |
| #220 and #223 | `.github/workflows/rinovyx-browser-e2e.yml`, `public/index.html`, `scripts/test-rinovyx-browser.mjs` | Both alter browser workflow triggers, responsive order-action layout, route mocking and fulfilment-flow assertions. | Reconcile branch filters, CSS and the browser test harness into one final file set; run Browser E2E and general CI on the exact combined head. |
| #220 and #221 | Migration 082 files with different filenames | Both introduce a migration numbered 082: `082_rinovyx_buyer_order_case_runtime_grants.cjs` versus `082_rinovyx_restrict_buyer_order_case_function_execution.cjs`. | **Do not integrate both as-is.** Renumber one migration in a single reconciled migration sequence, inspect the complete SQL semantics, and run the full historical PostgreSQL migration upgrade. |
| #216 and #225 | `package.json`, `package-lock.json` | Both apply the same `infinyx` → `rinovyx` package rename and description change; #225 adds a package/lockfile synchronization test. | Apply one canonical metadata rename and retain #225's synchronization test. Preserve #216's unique historical security-document branding note separately. |
| #198, #200, #216 and #224 | `README.md`; #200 and #224 also add/update `docs/README.md` | Competing README generations overlap; #216 has a partial brand update while #224 provides the complete V1 engineering README/index. | Select the V1 README/index from #224 as the active V1 version; preserve older main-targeted history and #216's unique security-record note separately. |
| #220 and #212 | `.github/workflows/ci.yml` | The V1 implementation PR and its remediation PR both touch CI. | Rebase/reconcile against the latest intended V1 base and run CI on the final exact head. |

The migration-number collision is a release-blocking integration defect if both migrations are allowed into one migration ledger unchanged. It is not proof that either migration's SQL is itself incorrect; it is a sequencing conflict that must be resolved before PostgreSQL validation.

## 8. Integration sequence correction

The changed-file review changes the practical review order:

1. Reconcile #220, #221, #222 and #223 into a single CI workflow result and a collision-free migration sequence. Review SQL grants and API behavior together.
2. Run the complete PostgreSQL historical migration upgrade and RLS integration on that exact reconciled head.
3. Review #222 independently (environment template and operations docs).
4. Integrate the V1 README/index from #224 only after checking it against the final active implementation tree.
5. Reconcile #216 and #225 as one package-identity decision; keep the repository URL slug unchanged unless the owner separately decides otherwise.
6. Review #226 and #227 governance documents as a documentation-only set.
7. Revalidate the entire candidate branch and browser journey before requesting any founder integration decision.

This sequence is based on observed path collisions, not an assertion that the PRs are already compatible. No PR was merged, closed, retargeted, rebased, or deleted as part of this review.


## 9. Focused technical review — PR #220 and #221

The exact PR heads were inspected on 2026-12-13:

- PR #220 head: `4f057796a08db85d1de6abb49fad246012efd719`.
- PR #221 head: `8efad58c45d7100cc6fd6cf23e011266ccac60a6`.

### Migration 082 semantics

Both migrations target the same three SECURITY DEFINER buyer order-case functions:

- `rinovyx_submit_buyer_order_case(bytea, text, text)`
- `rinovyx_get_buyer_order_cases(bytea)`
- `rinovyx_buyer_respond_to_order_case(bytea, uuid, text)`

PR #220 revokes EXECUTE from PUBLIC and grants it to `infinyx_app`. PR #221 revokes from both PUBLIC and `infinyx_app`, then grants it back to `infinyx_app`. Their final intended privilege state is materially the same for the application runtime role, while PR #221 makes the revocation explicit before re-granting. This does not remove the migration-number collision: only one ordered migration can own sequence 082. A single reconciled migration and one integration test must verify the effective ACLs for all three functions after the complete historical upgrade.

### PR #220 validation evidence

At the inspected head SHA, GitHub reported both workflows completed successfully:

- CI run `49103606274`: PostgreSQL RLS integration, historical migration upgrade, dependency security audit, OIDC/BFF interoperability, and the Ubuntu/Windows/macOS Node matrix all succeeded.
- Browser E2E run `49103606269`: RTL browser E2E succeeded.

This is evidence for PR #220's exact head only. It is not evidence for a combined #220/#221/#223 candidate.

### PR #221 buyer-contact authorization finding

PR #221 adds `order.buyer_contact.read` and permits owner, admin and manager roles while denying editor and viewer. It adds `Cache-Control: no-store` and a successful privileged-access audit event. Those are useful controls, but the reviewed API path still needs a provenance authorization gate.

Migration 081's `rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid)` checks tenant, order ID, `order_origin = 'storefront'`, and `buyer_contact_shared_at`; it does not check `orders.acquisition_class_snapshot` or its verification actor/evidence. The API then decrypts and returns the contact for an authorized manager. The active V1 acquisition-provenance ADR requires seller contact access only for verified `seller_owned_channel` acquisition; `rinovyx_agent`, `rinovyx_platform`, and `unknown` must remain mediated and must not disclose private buyer contact to the seller.

**Disposition: security blocker.** Before integration, the contact retrieval must fail closed unless the immutable order snapshot proves verified seller-owned acquisition, and tests must cover seller-owned verified, agent, platform, unknown/unverified, and cross-tenant cases. The gate should be enforced at the trusted database boundary or an equivalently protected transaction boundary, not by a seller-editable channel label.

### PR #221 initial CI and provenance findings — superseded by Section 10

At the initial review point, the inspected #221 head had only push-event CI evidence and the buyer-contact function lacked the later provenance restriction. Those findings were remediated on the isolated PR branch: Section 10 records the later pull-request trigger, migration 083, added integration coverage and successful exact-head PR-event CI. Do not treat the initial findings below as current status.

The migration-082 filename collision with PR #220 remains open and is analyzed separately above. No code was merged into the V1 base, and no production database or deployment was changed.

## 10. Follow-up evidence and remediation — 2026-12-13

The exact-head CI evidence for PR #221 was clarified from the GitHub Actions run metadata:

- Run `49102279964` on SHA `9defc7d4f172649c2c674e3fcb31c4d859c2949e` was a **push** event, not a `pull_request` event. All 10 GitHub Actions jobs succeeded, including PostgreSQL RLS, historical migration upgrade, dependency audit, OIDC/BFF interoperability and the OS/Node matrix.
- A separate Cloudflare Workers check on that SHA concluded `failure`. It is not one of the 10 GitHub Actions jobs and does not evidence a successful deployment. Treat it as an external integration check, not as application-test evidence.
- The earlier review note is therefore narrowed: successful exact-head push CI existed; the missing evidence was specifically a PR-event run against the V1 base.

### PR #221 changes after the review

The isolated PR #221 branch received these additional changes:

1. Added `feat/rinovyx-v1-complete-pilot-20261212` to the `pull_request.branches` filter in `.github/workflows/ci.yml`, so subsequent changes can run on the intended PR base.
2. Added forward-only Migration 083. The buyer-contact SECURITY DEFINER function now returns ciphertext only when the immutable order snapshot proves `seller_owned_channel`, actor `seller`, a non-null evidence ID, and a non-null recorded timestamp, in addition to the existing tenant, storefront-origin and buyer-consent checks.
3. Added a PostgreSQL integration test proving that a storefront order with unknown acquisition provenance returns no buyer contact, and assertions that the function definition contains all four provenance gates.
4. Updated the historical migration workflow's expected count from 79 to 80 for the additional migration.

The initial provenance-remediation candidates exposed two test issues, both corrected in subsequent commits. The latest exact head is `8efad58c45d7100cc6fd6cf23e011266ccac60a6`; PR-event CI run `49107563382` completed successfully with all 10 GitHub Actions jobs passing.

### Remaining integration blockers

- PR #220 and PR #221 still each introduce a different migration numbered 082. This is a confirmed hard conflict: `scripts/check-migrations.mjs` rejects duplicate three-digit prefixes and `npm run db:migrate:check` therefore fails when both files are present. The collision remains unresolved and must be reconciled once on a combined candidate; Migration 083 does not remove that conflict.
- The new provenance gate deliberately withholds contact for `rinovyx_agent`, `rinovyx_platform`, `unknown`, and unverified orders. The positive PostgreSQL integration test creates an active seller campaign, records attribution through the trusted SECURITY DEFINER writer under the `infinyx_app` session identity, snapshots verified seller-owned provenance onto an order, and verifies that the getter returns decryptable contact. The same suite verifies that unknown-provenance orders return no contact; the direct-settlement acceptance test now expects withholding for its unknown-provenance order. Agent/platform/unknown cases remain fail-closed by the exact-class SQL predicate; agent/platform positive data writers are not yet implemented.
- The PR remains Draft and unmerged. The separate Cloudflare Workers check concluded `failure` on the latest head; it is not one of the 10 passing GitHub Actions jobs and did not report a successful deployment. No merge, production migration, deployment, or branch deletion was performed.

## 11. PR #223 browser-flow overlap review — 2026-12-13

PR #223 is not only a workflow-trigger change. Its exact patch overlaps PR #220 in three files:

- `.github/workflows/rinovyx-browser-e2e.yml`: both add the active V1 branch to push and pull-request filters; PR #223 also adds the integration and remediation branches.
- `public/index.html`: both change the responsive layout for order-action controls, with different CSS implementations.
- `scripts/test-rinovyx-browser.mjs`: both change marketing-agent route mocks, fulfilment transition simulation, category selection, mobile overflow diagnostics and order-flow assertions.

PR #223 exact head `54eb8d8b2c027da26eb3246b2aa7e634e8a0f250` has successful Browser E2E runs for both push (`49105339698`) and pull_request (`49105329444`) events, plus successful general CI on push (`49105339683`). The general CI workflow did not run on a pull_request event for this V1 base; its own PR branch filter remains a separate gap.

The separate Cloudflare Workers check failed and did not report a successful deployment. PR #223 remains Draft and unmerged. Its three overlapping files must be reconciled with PR #220 before a combined integration candidate is validated.
## 12. PR #222 runtime environment and hosting review — 2026-12-13

PR #222 adds the private runtime environment template and staging runbook. Review found that the new documentation declared `RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY` mandatory, but the runtime config schema did not yet require or validate it. The isolated PR now:

- requires the buyer-contact key whenever `RINOVYX_AUTHENTICATED_API_ENABLED=true`;
- validates canonical Base64 encoding of exactly 32 bytes;
- rejects reuse of the session, transaction or rate-limit keys;
- tests missing, malformed, wrong-sized and reused buyer-contact keys.

The staging runbook was also corrected to reflect the Founder-selected Render target in Frankfurt, rather than claiming the provider/region were undecided or presenting Railway setup instructions. No Render resources or deployment were created.

### Cost and persistence gate

The current staging runtime stores its audit database at `/data/audit.sqlite`, which requires a persistent disk. Render's official documentation states that persistent disks are available for paid web services, private services and background workers; a disk-backed service is single-instance and does not support zero-downtime deploys. Therefore this exact SQLite-backed staging design is **not free-tier deployable** on Render. The free-first path remains local until the Founder approves a paid disk-backed staging service or a separately reviewed durable audit-storage change.

Verified provider references: [Render regions](https://render.com/docs/regions), [persistent disks](https://render.com/docs/disks), [web services and port binding](https://render.com/docs/web-services), and [health checks](https://render.com/docs/health-checks).

Latest PR #222 head: `0ac4de03dca52727005837053a926242028fe91e`. PR-event CI run `49108251994` passed all 10 GitHub Actions jobs, including the Keycloak/OIDC/BFF integration after the new test key was added. The separate Cloudflare Workers check concluded `failure`; it is external to those 10 jobs and no deployment was performed. PR #222 remains Draft and unmerged.
## 13. PR #216 / #225 package identity and PR #224 README reconciliation — 2026-12-13

PR #216 and PR #225 both rename the private npm package from `infinyx` to `rinovyx` and change the package description to `RINOVYX AI Business Operating System`. Their `package.json` and `package-lock.json` hunks are identical in intent. PR #225 additionally adds `test/package-metadata.test.ts`, which verifies that the manifest and lockfile root identities stay synchronized; retain this test with one canonical metadata change.

PR #216 also adds a unique historical-branding note to `docs/security/RINOVYX-SECURITY-FOUNDATION-001.md`; preserve that document update separately. Its partial README rewrite overlaps PR #224's full active-V1 README and should not replace the latter.

PR #225 exact head `7a8ababf933a8014040ecc8e49caa6d6223cee66` passed all 10 GitHub Actions jobs on push (`49104970841`), including PostgreSQL, Keycloak and the Node 22/24 matrix. No pull_request-event CI run was found for its V1 base. Its separate Cloudflare Workers check failed and did not constitute a failed GitHub Actions job.
## 14. PR #226 repository contribution and security reporting review — 2026-12-13

PR #226 adds `.github/PULL_REQUEST_TEMPLATE.md`, `CONTRIBUTING.md` and `SECURITY.md`. The inspected content is coherent with the non-production status and approval boundaries: it requires exact-SHA evidence, discourages unreviewed destructive cleanup, preserves tenant/security controls, and directs suspected vulnerabilities away from public issues and pull requests.

CI evidence is incomplete on exact head `5ba44902d3e436ec979eace2b666458a047bae29`: two push runs were cancelled, one dependency-audit job completed successfully, and no pull_request-event run was found for the active V1 base. Treat the PR as documentation-reviewed but not fully CI-validated. PR #226 remains Draft and unmerged.
## 15. Migration 082 SQL comparison — canonical ACL behavior

The two prefix-082 migrations were compared directly:

- PR #220 revokes all privileges from `PUBLIC`, then grants `EXECUTE` to `infinyx_app`.
- PR #221 revokes all privileges from both `PUBLIC` and `infinyx_app`, then grants only `EXECUTE` back to `infinyx_app`.

Both target the same three buyer order-case SECURITY DEFINER functions. Under the expected current ACL they converge on the same intended access, but the #221 form is stricter: it clears any pre-existing direct `infinyx_app` grant options before restoring only EXECUTE. For one canonical prefix-082 migration in a combined candidate, prefer the #221 reset-then-grant SQL after confirming the migration owner/runtime-role assumptions. Preserve the non-overlapping code and tests from both PRs. The duplicate-prefix checker still requires exactly one migration file with prefix 082.
## 16. Founder-approved payment-evidence contract — blocking V1 discrepancy

End-to-end source review of PR #221 found a material mismatch with the Founder-approved payment and commission workflow: The discrepancy originates in the active V1 base itself (and therefore also affects integration proposal PR #212), not only in PR #221's incremental changes:

- Migration `078_retire_buyer_payment_review_queue_for_direct_settlement.cjs` disables the 24-hour finance-review queue; migration `080_rinovyx_retire_legacy_buyer_receipt_functions.cjs` revokes runtime execution from buyer receipt/token database functions.
- `src/api/rinovyx-public-storefront-router.ts` rejects the legacy buyer receipt-evidence and confirm-receipt endpoints with `buyer_receipt_evidence_not_in_v1`.
- `src/api/rinovyx-order-router.ts` instead records a seller-only direct-payment attestation. The request accepts only an idempotency key; the persisted response labels it `seller_attestation`, `seller_reported_unverified`, `independentlyVerified: false`, and `platformReceivedFunds: false`.
- `src/api/rinovyx-commission-router.ts` allows commission assessment after that seller attestation is persisted.
- The source comments explicitly say this flow creates no 24-hour finance-review job, platform receivable or selling suspension.

This conflicts with the approved business contract: the buyer pays the seller directly and then submits payment proof to RINOVYX; without buyer-submitted proof, the sale is not registered as commission-eligible. Seller commission settlement is a separate 24-hour process, independently verified by RINOVYX finance, with the agreed suspension rule when the seller fails to settle. Buyer evidence and seller commission settlement are distinct controls and must not be collapsed into seller self-attestation. The branch's own PostgreSQL integration test explicitly expects buyer receipt upload and confirmation to return 404, then records seller attestation and expects a payable assessment. Its migration test also verifies that historical buyer-receipt tables remain in the database while all V1 runtime access is revoked. This confirms the discrepancy is deliberate in the current branch, not merely a missing UI control.

**Integration gate:** do not treat the current PR #221 receipt/commission behavior as V1-final. The flow needs a Founder-policy-aligned redesign and tests for buyer-submitted evidence, no commission eligibility before that evidence, independent seller settlement/reconciliation, 24-hour suspension, auditability and idempotency. This is a product/financial-contract blocker, not a cosmetic review comment. No financial operation or production migration was performed.

## 17. Migration ledger count correction for #220 + #221

The active V1 base contains 78 numbered migration files. PR #220 adds one prefix-082 migration and updates the CI historical-upgrade assertion from 78 to 79. PR #221 adds two migrations (its own prefix-082 plus prefix-083), bringing its branch to 80 migration files. A combined candidate retaining one canonical prefix-082 migration and PR #221's prefix-083 must therefore contain **80** numbered migrations, not 79. The CI expected-current-count assertion from PR #220 must be reconciled to 80 when the duplicate prefix-082 files are collapsed. Tree inspection confirms no duplicate numeric prefixes within either individual PR head; the duplicate occurs only when the two prefix-082 variants are combined.
## 18. Core Engine financial runtime cross-line audit — PR #143

PR #143 (`feature/security-foundation-v1-integrated` → `release/core-engine-b01-baseline`) contains a separate financial-runtime foundation. It must not be described as integrated into the active V1 product branch.

Verified scope on PR #143:

- Daily settlement groups commission statements by fixed `Asia/Tehran` calendar day. Manual statement close and seller payment-submission claim routes exist.
- Independent platform-finance payment verification is implemented behind platform permissions and MFA step-up. This is a manual human verification boundary, not a bank feed.
- Merchant suspension/reactivation commands are manual, owner-authorized and audited. The router explicitly starts no scheduler or background worker; no automatic cutoff execution is active.
- The bank reconciliation engine and worker are provider-neutral. `BankFeedAdapter.fetchPostedTransactions` is an injected interface; no Bank Melli-specific adapter exists in the branch tree.
- The bank design document explicitly states runtime is disabled, no bank credentials/endpoint/webhook secret/live feed is configured, and provider integration is blocked on bank-issued access. The worker and dedicated DB pool do not prove live bank connectivity.
- The policy document marks financial execution NOT AUTHORIZED and private staging NOT PROVISIONED.

### Cross-line policy reconciliation required

The Core Engine settlement policy R0.2 permits customer-payment eligibility after merchant confirmation or an explicitly approved reliable evidence source. The active V1 direct-settlement implementation instead accepts a seller-only unverified attestation and has retired the buyer receipt endpoints. The Founder-approved buyer-payment evidence requirement must be reconciled explicitly before these lines are connected. Buyer-to-seller payment evidence and seller-to-RINOVYX commission settlement are separate financial events. Two further implementation contracts differ: the Core Engine commission router requires a fulfilled order with a non-null `campaign_id` and uses a 500-bps default rate primitive, while active V1 accepts proven RINOVYX storefront-origin orders and uses immutable per-category rates from policy V3 (copied from the reviewed category schedule). A direct integration must preserve V1's approved category-rate snapshots and storefront eligibility; it must not silently reintroduce the flat 5% default or campaign-only eligibility.

Integration gate: preserve PR #143 as the separate Core Engine line until an explicit integration plan is approved; implement and test the selected buyer-payment evidence contract; connect the statement/verification/suspension runtime to the active V1 commission ledger; add a provider-specific Bank Melli adapter only after official bank-issued access and technical documentation; and add a scheduler only after manual state transitions, monitoring, idempotency and operational recovery are accepted. No bank account credentials, production finance operation, migration, deployment or live provider access was used in this review.
## 19. Browser-flow file reconciliation recommendation — PR #220 and #223

Both isolated Browser E2E workflows passed, but the shared-file implementations should be composed rather than independently integrated:

- `public/index.html`: prefer PR #220's stricter mobile order-action layout, which bounds the select to full width and applies `min-width: 0`, `max-width: 100%` and wrapping behavior to avoid narrow-screen overflow.
- `scripts/test-rinovyx-browser.mjs`: retain PR #223's broader overflow diagnostics, explicit `تحویل تکمیل شده` assertion and `.first()` selection for the cancel action; combine them with PR #220's explicit fulfilment-state initialization and transition mock.
- `.github/workflows/rinovyx-browser-e2e.yml`: retain the union of the intended push and pull-request branch filters without duplicate entries.

This is a source-level reconciliation recommendation only. No combined browser file has been written. A single Browser E2E and general CI run on the exact combined candidate remains required.
## 20. Combined technical candidate validation — PR #228

A dedicated candidate branch was created from the latest PR #221 head and composed with PR #220's API/BFF parser-boundary changes and tests, plus PR #223's browser workflow and test improvements. The composition deliberately uses one canonical migration 082 from #221 (the stricter reset-then-grant ACL form) and retains migration 083. The PR #220 migration test was adapted to assert the canonical combined revoke clause.

Candidate PR: [#228 — technical candidate for V1 remediation](https://github.com/hamidyaghobi70-beep/infinyx/pull/228)

- Branch: `integration/rinovyx-v1-technical-candidate-20261213`.
- Final validated head: `87eaf9b9c09ecb4f3dc64888cc54623953679c5b`.
- Compare against active V1: 23 commits ahead, 0 behind; 19 changed files.
- Migration ledger: 80 numbered migration files, no duplicate prefixes; historical-upgrade expectation is 80.
- GitHub Actions CI run `49110158147`: **all 10 jobs passed**, including Node 22/24 across Ubuntu/macOS/Windows, PostgreSQL RLS, historical migration upgrade, dependency audit and Keycloak/OIDC/BFF integration.
- Browser E2E run `49110158169`: **passed**.
- Separate `Workers Builds: infinyx` check: **failed**. It is an external Cloudflare-provided check, not part of the 10 successful GitHub Actions jobs; no successful deployment is evidenced by that failed check.

This validates the technical composition of the #220/#221/#223 changes on one exact head. It does **not** clear the active V1 payment-evidence/commission-settlement policy blocker documented in Section 16 and Section 18. PR #228 remains Draft and unmerged; no production migration, deployment or financial operation was performed.
## 21. Cloudflare GitHub App check metadata clarification — 2026-12-13

The latest `Workers Builds: infinyx` check on PR #228 head `87eaf9b9c09ecb4f3dc64888cc54623953679c5b` was inspected beyond its conclusion field:

- Check run ID: `151068037987`.
- GitHub App: `cloudflare-workers-and-pages` (Cloudflare's GitHub App).
- Check details target: Cloudflare dashboard path `/workers/services/view/infinyx/production/builds/a26f3263-67fe-4f19-8355-eb26f1bd93b6`.
- Script label: `infinyx`; environment path: `production`.
- Check conclusion: `failure`.

This is stronger evidence than a generic external status: the Cloudflare GitHub App is connected to the repository and the check metadata references a configured Worker service target named `infinyx` in the `production` namespace. It does **not** establish who created or owns that configuration, whether a live Worker currently serves traffic, or whether this failed build deployed anything. The failed check does not evidence a successful deployment. This conflicts with the earlier assumption that no Cloudflare target exists, so that assumption is withdrawn pending account-owner verification. A recursive source-tree inspection of the technical candidate found no `wrangler.toml`, `wrangler.jsonc`, Cloudflare Worker entrypoint or Pages configuration, and `package.json`/`package-lock.json` contain no Wrangler dependency. The Worker target therefore appears to be configured externally rather than represented by the current repository source; its dashboard build configuration and ownership still require account-side verification.

Do not modify, deploy, disconnect or delete the Cloudflare integration from this repository without explicit Founder direction. The selected hosting target remains Render/Frankfurt; this Cloudflare service target is an unexplained external integration to investigate separately.
## 22. PR #143 Core Engine finance and Bank Melli boundary — exact-head review

PR #143 remains Open/Draft/Unmerged on branch `feature/security-foundation-v1-integrated`, based on `release/core-engine-b01-baseline`. Exact head reviewed: `d806c85c32a3dfea19c821e0e7a77ac5f6049a0b`.

- PR-event CI run `49104023861`: all 9 GitHub Actions jobs passed, including PostgreSQL RLS, Keycloak OIDC/PostgreSQL BFF interoperability, dependency audit, and Node 22/24 on Ubuntu, macOS and Windows.
- Browser E2E run `49104023825`: passed.
- Separate Cloudflare check `Workers Builds: infinyx`: failed and reported `Not deployed`. It is not one of the successful GitHub Actions jobs and is not evidence of a successful release.
- The Cloudflare Workers and Pages GitHub App check metadata identifies a Worker script target named `infinyx` in the `production` namespace. The App's own description says it automatically deploys code to Cloudflare when a pull request is merged. The failed check does not prove a successful deployment or live traffic, and account ownership is not established; however, merging a code PR may trigger a production deployment. Do not merge or disconnect this integration without explicit Founder verification and direction.

The Bank Melli implementation is a provider-neutral deterministic reconciliation core plus a narrow worker interface, restricted database role, TLS-only dedicated-pool constructor, immutable evidence tables, transaction idempotency and a database-backed expiring lease. It is not a Bank Melli integration. No Bank Melli adapter, credentials, active account binding, dedicated service login membership, scheduler or provider polling configuration exists. Migration 040 is forward-only and has not been run in production.

The Core Engine settlement/suspension flow remains manual: no scheduler, reminder delivery, automated cutoff execution or automatic suspension worker is active. Its flat 500-basis-point/campaign-attributed commission assumptions also differ from active V1 category-rate/storefront eligibility. Keep PR #143 separate from V1 until a tested policy adapter is designed; do not reintroduce campaign-only eligibility or a flat rate into the V1 product line.

## 23. PR #229 — alternative buyer-evidence proposal (not approved)

Draft PR #229: [Propose buyer evidence alternative for V1](https://github.com/hamidyaghobi70-beep/infinyx/pull/229).

- Branch: `design/rinovyx-payment-evidence-contract-v1-20261213`.
- Base: technical candidate branch from PR #228, base SHA `87eaf9b9c09ecb4f3dc64888cc54623953679c5b`.
- Latest head SHA: `ca61ec6e15122eb10914487d426b850652b1cfd1`.
- Scope: one alternative product/engineering contract document; no runtime code or migration changes.
- The proposal distinguishes buyer-to-seller payment evidence from seller-to-RINOVYX commission settlement and defines token/privacy/storage constraints.

**Policy status:** NOT Founder-approved. It conflicts with the current RINOVYX V1 daily-settlement policy R0.2, which uses seller attestation as the sale/commission accounting event and prohibits automatic merchant suspension in V1. It must not supersede the current policy without an explicit Founder decision.

## 24. PR #230 — superseded buyer-evidence code prototype; do not integrate

Draft PR #230: [Prototype buyer evidence alternative for V1](https://github.com/hamidyaghobi70-beep/infinyx/pull/230).

- Branch: `fix/rinovyx-buyer-payment-evidence-v1-20261213`.
- Base: PR #228 technical candidate, base SHA `87eaf9b9c09ecb4f3dc64888cc54623953679c5b`.
- Latest inspected head: `48f0596ad0cf63a4316e823f862ed0caebd1302a`.
- Contains forward-only migrations 084 and 085, a deterministic buyer receipt token, a private upload page, a buyer-evidence commission gate and unit/integration tests.
- Private receipt storage remains unconfigured. The 24-hour merchant settlement automation is not implemented.

PR #230 is a superseded prototype of the alternative in PR #229, **not part of the approved V1 implementation**. Its first exact-head CI attempt failed for two issues: PostgreSQL truncated an overlong function identifier to 63 bytes, creating a name collision; and a test regular expression had invalid escaping. Both were corrected in later commits. Latest exact-head validation at `48f0596ad0cf63a4316e823f862ed0caebd1302a`:
- Browser E2E push `49113462462` and pull_request `49113468988`: passed.
- Historical migration upgrade in CI `49113468978`: passed with 82 migrations.
- Dependency audit and Node 22/24 matrix: passed.
- PostgreSQL RLS Integration in `49113468978`: failed. Existing campaign/marketing commission tests receive the new buyer-evidence prerequisite, buyer-contact integration fixtures lack the new HMAC key, and the new buyer upload integration test returns 503 rather than 202.
- Separate Cloudflare Workers check failed; no deployment evidence.
- Push-event general CI `49113462441` was queued at latest inspection.

This confirms the prototype is not technically validated and is not eligible for integration. Keep PR #230 Draft and unmerged; do not provision storage, run production migrations or deploy.

## 25. Controlling V1 finance policy and retrieved Founder decision

The controlling V1 decision is recorded in `docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md`, section **Founder-approved V1 money-flow correction — 2026-12-13**, together with the current R0.2 daily-settlement policy:

- Buyer and seller settle the product purchase directly with each other.
- RINOVYX never receives, routes, holds, verifies, refunds or disburses buyer purchase funds.
- RINOVYX records seller-reported sale facts/attestation, calculates commission from the immutable order and accepted policy snapshot, and receives only its own commission and subscription revenue.
- Buyer receipt verification, mediated checkout, seller receiving-account verification and seller payout are superseded and are not V1 requirements.
- Seller attestation is a claim about buyer-to-seller payment, not independent bank verification. Independent finance verification applies to seller commission payments owed to RINOVYX.
- The 24-hour interval is a manual finance-review trigger. Automatic store suspension and growth-service restriction are prohibited in V1.

The directly retrieved user approval F-07 states: if the 24-hour interval expires before the settlement invoice is legally due, keep the Outbox item pending and do not suspend the merchant; recheck at the actual legal due date. This constraint is binding.

Therefore PR #228's seller-attestation path aligns with the Founder-approved V1 money-flow correction. PRs #229 and #230 are superseded alternatives retained only for historical comparison. Do not label buyer receipt upload or automatic suspension as V1 requirements.

## 26. PR #231 — candidate-line RINOVYX engineering README

Draft PR #231: [Align candidate repository with RINOVYX V1](https://github.com/hamidyaghobi70-beep/infinyx/pull/231).

- Branch: `docs/rinovyx-v1-readme-candidate-20261213`.
- Base: PR #228 technical candidate, base SHA `87eaf9b9c09ecb4f3dc64888cc54623953679c5b`.
- Head SHA: `523edd16906446b5998eaf0679e2eb434859c563`.
- Files: root `README.md` and new `docs/README.md`.
- The README now identifies RINOVYX V1, states non-production status and distinguishes source presence from runtime activation, external provisioning and release readiness. It explicitly preserves the current seller-attestation direct-settlement policy and does not claim buyer-fund custody or bank settlement.
- Link validation on the exact branch tree: all 10 README internal links and all 21 documentation-index internal links resolve.

PR #231 is documentation-only, Draft and unmerged. No CI workflow was triggered for its docs-only paths at latest inspection; direct link validation was completed against the branch tree. The source PR #224 remains open against the active V1 base; no PR was retargeted or merged.

## 27. Render account inventory and staging readiness — 2026-12-13

Read-only inspection of the connected Render workspace found existing demo/preview services in Frankfurt on Free compute. These are not the dedicated Private Staging environment defined by the runtime guide. The staging guide has been corrected to record Render/Frankfurt as the selected provider/region and to distinguish existing demos from dedicated staging.

Current constraints:
- Render Free Web Services use an ephemeral filesystem, spin down after 15 minutes idle and cannot attach persistent disks. Local SQLite audit files would be lost on restart/redeploy/spin-down.
- Free Render Postgres expires after 30 days and does not support backups.
- The current runtime requires durable SQLite audit storage at `/data/audit.sqlite`; therefore the current Free Web Service tier cannot host the intended durable staging runtime safely.
- A paid persistent disk or a separately engineered durable audit-store alternative would be required. No paid plan, disk, database, service or deployment was created.

A read-only service configuration inspection also found that at least one service named as a private demo has an unrestricted all-IPv4 network allowlist. The service has environment-variable names for demo-only mode, demo login password and demo session secret, but their values were deliberately not inspected; therefore application-level authentication enforcement is still unverified. Do not describe that service as network-private or place real customer data in it until the Founder verifies the access controls and approves any remediation. No service configuration, allowlist, deployment or suspension was changed.

## 28. Cloudflare GitHub App deployment hazard — merge hold

Exact PR #228 head `ca7606a86c082763a0b5fae662d2f1354ed53394` has a failed external check from the installed Cloudflare Workers and Pages GitHub App:

- Check name: `Workers Builds: infinyx`.
- Check run: `151084693972`.
- Check metadata links to script `infinyx` under the `production` namespace.
- The GitHub App description explicitly says it automatically deploys code to Cloudflare when a pull request is merged.
- The check failed; it is not evidence of a successful deployment or live traffic.

This is a potential production-deployment path, not merely an unrelated status badge. It conflicts with the recorded Render hosting choice and the Founder's earlier statement that no Cloudflare project was intentionally created. Actual account ownership and live traffic have not been verified. **Do not merge any PR into the repository** until the Founder verifies the Cloudflare account/script and decides whether the integration should be disconnected/disabled or retained intentionally. The same Cloudflare check has appeared on documentation PRs as well as code PRs, so do not assume a docs-only merge is exempt. No Cloudflare settings, GitHub App installation, service, or deployment have been modified.
