# RINOVYX Repository Engineering Audit — Baseline 2026-12-13

**Status:** Initial repository-wide engineering audit; not a production security certification.  
**Audited implementation snapshot:** `feat/rinovyx-v1-complete-pilot-20261212`  
**Exact implementation SHA:** `3c4064fe1f9f39a2eda433b9fdec5041cdfa6126`  
**Audit branch:** `audit/rinovyx-repository-engineering-20261213`  
**Repository default branch:** `main`  
**Active V1 integration PR:** [#212](https://github.com/hamidyaghobi70-beep/infinyx/pull/212)

This report is deliberately snapshot-based. The V1 implementation branch is active and receives concurrent commits. Findings must be revalidated against the exact head SHA before remediation or release decisions. No source code, migration, workflow, existing branch, existing PR, or Haniyeh-related review artifact was changed as part of this audit baseline.

## 1. Executive assessment

RINOVYX V1 is a substantial TypeScript/Node.js modular-monolith codebase with a meaningful set of commerce, identity, tenant-security, agent-governance, persistence, migration and automated-test components. The current V1 tree contains 534 Git tree entries, including 125 source files, 129 test files, 76 PostgreSQL migration files and 133 documentation files.

The current exact V1 head, `3c4064fe1f9f39a2eda433b9fdec5041cdfa6126`, has a green GitHub Actions CI run (#6557): all 10 reported jobs passed, including the Node 22/24 operating-system matrix, PostgreSQL RLS integration, historical migration upgrade, Keycloak/OIDC + PostgreSQL BFF interoperability and dependency security audit.

That is positive evidence for the tested commit, but it does not establish production readiness. The repository still has important governance, CI-targeting, documentation, branch-lifecycle and end-to-end acceptance gaps. The V1 integration PR remains Draft. Browser E2E is not currently wired to the active V1 branch. Public checkout/payment and settlement capabilities must continue to be described according to their actual guarded behavior, not inferred from the presence of routes or migrations.

## 2. Scope and evidence

The audit baseline inspected:

- repository metadata, default branch, visibility and branch inventory;
- the active V1 tree and exact source/test/migration/documentation counts;
- package manifest, TypeScript configuration and Vitest configuration;
- CI and browser E2E workflow definitions;
- current V1 PR metadata and changed-file inventory;
- brand-migration and documentation PR metadata;
- the current V1 CI run and its individual job conclusions;
- the direct-settlement migration and its adjacent API/integration tests;
- explicit Haniyeh-related branch and review-handoff names.

Primary evidence:

- [V1 implementation snapshot](https://github.com/hamidyaghobi70-beep/infinyx/tree/3c4064fe1f9f39a2eda433b9fdec5041cdfa6126)
- [CI run #6557](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/49094585213)
- [V1 integration PR #212](https://github.com/hamidyaghobi70-beep/infinyx/pull/212)
- [Brand migration PR #216](https://github.com/hamidyaghobi70-beep/infinyx/pull/216)
- [Repository engineering documentation PR #200](https://github.com/hamidyaghobi70-beep/infinyx/pull/200)

## 3. Architecture characterization

The active V1 line is a **TypeScript / Node.js modular monolith**, not a fleet of independently deployed microservices.

The inspected implementation includes:

- Core Engine and controlled protected-operation execution;
- Express API composition, including a distinct opt-in authenticated/private-pilot composition;
- commerce and seller-facing API/domain surfaces for stores, customers, products, inventory, orders, fulfilment, disputes, commissions and growth;
- OIDC/session/CSRF and tenant authorization foundations;
- PostgreSQL persistence, tenant-scoped transactions, RLS and versioned migrations;
- a governed agent runtime/catalog/operation-gateway and AI usage/cost controls;
- SQLite Core operational audit and separate PostgreSQL security/domain persistence;
- Vitest/Supertest suites, process tests and PostgreSQL-backed integration suites.

The existence of a module, router, migration or agent implementation does not prove that it is enabled in the default runtime. Reviewers must trace each capability through the selected composition root, configuration, authorization, persistence and tests.

The active V1 branch is not the default branch. PR #212 is a Draft integration PR targeting `integration/rinovyx-v1-pilot-product-and-agent-20261212`; it currently lists 96 changed files. Its current head is the snapshot SHA recorded above.

## 4. Positive engineering evidence

### 4.1 TypeScript and test baseline

- TypeScript strict mode is enabled, including `noImplicitOverride`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
- The package declares Node.js `>=22.12.0`.
- The test stack uses Vitest and Supertest.
- The active V1 tree includes 129 test files.
- The CI workflow runs typecheck, build, migration-source validation, unit/API tests, process lifecycle tests and security-focused tests.

### 4.2 CI evidence at the audited SHA

CI run #6557 for exact SHA `3c4064fe1f9f39a2eda433b9fdec5041cdfa6126` completed with 10/10 jobs successful:

- PostgreSQL Historical Migration Upgrade;
- PostgreSQL RLS Integration;
- Keycloak OIDC and PostgreSQL BFF Interoperability;
- Dependency Security Audit;
- Node 22 and Node 24 verification on Ubuntu, macOS and Windows.

This green result supersedes any older CI result for the current snapshot. It does not automatically apply to later commits or other PR heads.

### 4.3 Migration validation correction

An earlier observed V1 commit, `f5442b93c97c901ad8c776ecd6fd99cccf7ff83e`, contained an incomplete item-validation condition in Migration 079. A subsequent commit, `6f6bf7741fdc50139fc47b85137fe12bf1eeba7c`, completed the product-ID and quantity validation and restored the integer quantity assignment. The audited head includes that correction, and its historical PostgreSQL migration-upgrade job passed.

This is recorded as a resolved snapshot finding, not as a defect still present at the audited head. The event demonstrates why migration review must be tied to exact SHAs and backed by real PostgreSQL execution rather than JavaScript syntax checking alone.

## 5. Findings and risk register

Severity definitions: **P1** = high-priority engineering/release-control issue; **P2** = material maintainability, governance or assurance gap; **P3** = documentation/hygiene improvement. These are audit priorities, not claims of an exploited vulnerability.

### F-01 — Active V1 PR targets are not consistently covered by CI pull-request filters

**Severity:** P1  
**Status:** Confirmed

The main CI workflow includes the active V1 branch in its `push.branches` list, but does not include `feat/rinovyx-v1-complete-pilot-20261212` in its `pull_request.branches` target list.

Consequences observed:

- PR #212 targets the integration branch, which is covered by the current CI filter; its current V1 head has a green run.
- PR #216 targets the active V1 branch, but no pull-request workflow run was returned for its head SHA.
- PR #214 also targets the active V1 branch and no pull-request workflow run was returned for its head SHA.

**Required remediation:** add the active V1 integration target to the pull-request workflow filters (and review every supported integration/release target), then verify the checks on the exact PR heads. Do not treat a green run on PR #212 as evidence for PR #216 or #214.

### F-02 — Brand identity remains inconsistent on the active V1 line

**Severity:** P1  
**Status:** Confirmed

At the audited V1 SHA:

- `README.md` still identifies the project as INFINYX;
- `package.json` still uses package name `infinyx` and the old product description;
- PR #216 is open and not merged;
- PR #216 targets the active V1 branch using an older base SHA (`2b1255ccec2fc0773c33e68f04e04e3ac776a558`), while the audited V1 head is 49 commits ahead of that base snapshot;
- GitHub reports PR #216 as not mergeable, and no CI run was returned for its head.

**Required remediation:** reconcile the migration branch against the latest V1 head without overwriting concurrent changes; add the active target to CI; review package-lock consistency, historical identifiers, documentation links and external deployment naming. Preserve the repository slug `infinyx` unless the owner explicitly authorizes a URL change.

### F-03 — Public repository contributor and security-governance files are missing

**Severity:** P2  
**Status:** Confirmed at the audited tree

The repository is public. The audited root tree does not contain a `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md` or `CODEOWNERS` file.

This leaves external engineers without a clear contribution contract, license grant, vulnerability-reporting route or path-based review ownership.

**Required remediation:** obtain the owner's legal decision on the intended license; add contribution and security-reporting instructions; define CODEOWNERS only after ownership is agreed. Do not invent a license or assign Haniyeh-owned paths without confirmation.

### F-04 — Branch governance is uneven

**Severity:** P2  
**Status:** Confirmed

The repository exposes 277 branches in the inspected branch inventory. GitHub reports `main` as protected; the other 276 branches are not marked protected.

The current V1 feature branch and several integration/review branches therefore do not receive the same branch-level protection as `main`.

**Required remediation:** define a small number of supported long-lived integration/release branches and apply suitable protections: required checks, required review, stale approval dismissal where appropriate, restricted force-push/deletion and linear-history policy where compatible. Do not apply a blanket rule to every historical branch without first mapping its owner and purpose.

### F-05 — Browser E2E workflow does not target the active V1 branch

**Severity:** P2  
**Status:** Confirmed

The separate `rinovyx-browser-e2e.yml` workflow targets a limited set of earlier branches and does not include the active V1 implementation branch in its push or pull-request filters.

The main CI run therefore proves the 10 reported jobs, but does not prove the browser-level seller/buyer journeys on the current V1 head.

**Required remediation:** wire the supported V1 integration target into browser E2E and run the journey against a disposable test environment. Keep real payment, production storage and external side effects disabled.

### F-06 — Direct-settlement SQL behavior has gained real PostgreSQL E2E evidence, but edge-case coverage remains incomplete

**Severity:** P2  
**Status:** Partially remediated and verified at code head `ce888b7b07069f0473b467bc7478dfbfda563ee5`

The active V1 branch now includes a real PostgreSQL acceptance journey in `test/security/rinovyx-direct-settlement-order-commission.integration.test.ts`: public order intent → seller confirmation → fulfilment completion → seller-only payment attestation → V3 commission assessment → one commission-assessed ledger row → idempotent assessment replay. The test verifies the attestation remains `seller_reported_unverified`, that RINOVYX did not receive buyer funds, and that commission assessment does not require a buyer-reported receipt.

CI run #6660 passed all 10 jobs at exact code head `ce888b7...`, including the PostgreSQL integration suite. This closes the earlier gap that relied mainly on mocked route tests and migration-apply evidence.

**Remaining coverage:** mixed-category order assessment, every approved category rate in PostgreSQL, non-zero discount evidence and gross-before-discount basis when discounts are introduced, plus targeted malformed-input, idempotency-digest mismatch, concurrent stock and transaction rollback cases. The current storefront contract is `legacy-subtotal-only-v1` with zero discount capture; seller-originated sales outside the storefront remain a separate policy question.

**Required remediation:** add the missing edge-case PostgreSQL tests before expanding the V1 commercial policy. Do not treat the current one-category acceptance journey as proof of all commission-rate and discount scenarios.

### F-07 — Test quality gates lack explicit lint and coverage thresholds

**Severity:** P2  
**Status:** Confirmed from package and Vitest configuration

The package scripts expose build, typecheck, Vitest, process tests and database migration commands, but no lint command or coverage command. The Vitest configuration has no configured coverage thresholds, and the inspected CI workflow does not enforce a minimum coverage gate.

**Required remediation:** introduce a consistent lint/static-analysis command and a measured coverage policy. Set thresholds only after establishing a reliable baseline; do not add arbitrary thresholds that produce noise or encourage low-value tests.

### F-08 — Workflow action pinning policy remains unresolved; migration-count comment drift is corrected

**Severity:** P2 supply-chain hardening / P3 workflow hygiene  
**Status:** Partially remediated

The earlier audit snapshot found a stale human-readable migration-count comment (73) while the executable assertion and migration tree reflected a higher count. The active V1 workflow has since been updated to the current 78-migration baseline; that comment drift is resolved.

The workflow still references major-version action tags such as `actions/checkout@v4`, `actions/setup-node@v4` and artifact upload actions by mutable major tags. The repository has an existing issue (#39) concerning immutable SHA pinning.

**Required remediation:** keep the migration-count comment synchronized with the executable ledger assertion, and decide a repository-wide immutable action-SHA pinning policy with a controlled Dependabot/Renovate-style update process. Do not update action versions ad hoc across workflows.

### F-09 — Documentation authority and branch/PR lifecycle need consolidation

**Severity:** P2  
**Status:** Confirmed as a repository-management issue; detailed document-level reconciliation remains open

The active V1 tree contains 133 documentation files. The repository has a large historical branch inventory and at least 100 open PRs in the first 100 results of the current open-PR search; 61 of those 100 results had not been updated since 2026-12-06.

Several PRs are Draft, target different integration baselines or preserve earlier architectural/product decisions. This makes it difficult for a new engineer to determine which contract is authoritative without tracing PR dependencies and dates.

**Required remediation:** create an authoritative-document register with owner, status, supersedes/superseded-by, implementation link and last verified SHA. Build a PR/branch dependency matrix and obtain an explicit owner decision before closing, deleting or archiving anything.

## 6. Haniyeh and concurrent-work protection

The branch inventory contains explicitly Haniyeh-labelled review branches:

- `docs/commission-architecture-r0.3-haniyeh-review`
- `docs/commission-architecture-r0.3.1-haniyeh-review`

The repository also contains the Hanieh audit-handoff PR #105. These names are treated as ownership/review signals, not proof of the current human author.

Protection applied during this audit:

- no Haniyeh-labelled branch or handoff PR was edited, rebased, closed or deleted;
- no shared active V1 branch was edited by this audit;
- the active V1 head was re-read repeatedly because new commits were arriving during the read-only inspection;
- this audit record is isolated on its own branch and pins the exact V1 SHA reviewed;
- any overlap with Haniyeh's work must be resolved by comparing exact paths and commit SHAs before remediation.

This report does not assign ownership of any file or branch. Confirm ownership with the project owner before changing shared work.

## 7. Immediate remediation order

1. Preserve the current green V1 CI evidence and require checks on every PR targeting the active V1 branch.
2. Reconcile PR #216 against the current V1 head; do not merge while GitHub reports it unmergeable or without its own green checks.
3. Add PostgreSQL function-level tests for Migration 079's direct-settlement intent path.
4. Enable browser E2E on the V1 integration target and complete the seller-to-buyer pilot journey.
5. Establish public-repository legal, security-disclosure and contributor governance.
6. Agree branch protection and branch ownership rules; inventory before any cleanup.
7. Add lint and measured coverage gates.
8. Consolidate architecture/product/security documents into an authoritative register.

## 8. Audit limitations and next work

This is the first evidence-backed repository-wide baseline, not the final line-by-line code/security audit. The next audit pass must inspect:

- route-by-route authentication, authorization and tenant scoping;
- all SECURITY DEFINER functions, SQL grants, RLS policies and migration rollback behavior;
- order, inventory, fulfilment, commission, settlement and dispute invariants;
- agent tool authority, model/provider boundaries, usage budgets and approval semantics;
- private object-storage signing, content validation, lifecycle and failure cleanup;
- logging, secrets, rate limits, trusted-proxy assumptions and PII redaction;
- backup/restore, recovery, observability and deployment configuration;
- stale or conflicting product/architecture decisions and their implementation status.

A green CI run is evidence for one tested commit, not a production approval. No production deployment, live migration, payment, settlement, outbound marketing or public-checkout activation is authorized by this audit.


## Post-baseline observation — 2026-12-13

After the audited source snapshot, the active V1 branch advanced from `3c4064fe1f9f39a2eda433b9fdec5041cdfa6126` to `b02b87a198242b52d4300eeb751a209ba2dcb86b`. The intervening commit changes only `docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md`; no source, migration, test or workflow file changed in that commit. The updated V1 head has its own successful PR CI run #6559 (10/10 jobs passed). The V1 PR remains Draft.

This confirms the implementation evidence from the audited source snapshot remains applicable to the one-commit documentation-only advance. The audit remains pinned to SHA `3c4064fe1f9f39a2eda433b9fdec5041cdfa6126`; any later source change requires a new review delta.


### F-10 — Buyer-order-case SECURITY DEFINER functions were executable by PUBLIC

**Severity:** P1 security-design finding  
**Status:** Remediated by forward-only Migration 082; PostgreSQL integration verified.

Migration 075 originally granted PUBLIC execution to the three bearer-token buyer-order-case SECURITY DEFINER functions. Migration 082 now:
- Revokes all execution from both PUBLIC and `infinyx_app` on `rinovyx_submit_buyer_order_case(bytea,text,text)`, `rinovyx_get_buyer_order_cases(bytea)` and `rinovyx_buyer_respond_to_order_case(bytea,uuid,text)`.
- Grants EXECUTE only to the intended `infinyx_app` runtime role.
- Documents that public HTTP access is mediated by the application, which validates the expiring buyer bearer token before calling the functions.

A static migration test and a real PostgreSQL integration assertion verify that PUBLIC cannot execute any of the three functions and `infinyx_app` can. The full CI run #49101626202 passed on exact head `6d49b66ff96d5e93a54b0e1deb6f354a5223d2c9`, including PostgreSQL RLS integration and the historical migration upgrade to 79 migrations.

**Residual control:** retain the privilege regression test and re-check grants whenever future migrations alter these functions. This finding is considered remediated for the audited V1 code line.

### F-11 — Agent platform foundations are not equivalent to a live multi-agent AI system

**Severity:** P2 capability/maturity classification  
**Status:** Confirmed in the inspected V1 source

The V1 code currently exposes one centrally operated Smart Marketing Agent. The marketing API route uses `RinovyxLocalAgentOrchestrator` and a deterministic local draft generator, with product/store context fetched inside an authenticated tenant transaction. The generic `AgentModule` defaults to `DisabledModelPort` and explicitly registers no HTTP routes, tools, memory adapter, external provider or protected operation. The AI usage-reservation module describes itself as a pure state machine that must be persisted transactionally before provider dispatch; it is not itself durable usage accounting.

The agent catalog denies publication, outbound messaging, delegation, price changes, refunds, payouts, settlement finalization and dispute resolution. It does not dispatch separate sales, support, finance, analytics or product-specialist agents.

The catalog's approval map also contains entries for `product.propose_update` and `finance.reconciliation.propose`, although those operations are not in the currently allowed operation list and are denied before the approval class is evaluated. These appear to be dormant/future policy entries.

**Required remediation:** maintain this distinction in all engineering/product claims. Before enabling external model providers or additional agents, implement durable tenant-scoped usage reservation/settlement, provider dispatch authorization, approval evidence, audit and failure reconciliation. Remove or clearly label unreachable approval entries until their operations are intentionally enabled and tested.


### F-12 — Authenticated app composition intercepts the public `/api/public/*` routes

**Severity:** P1 functional/integration defect  
**Status:** Confirmed in the latest observed V1 composition (`cc75740627a87d65c3f96d6cfd71539c96de6e42`)

`createRinovyxAuthenticatedApiApp()` passes both an authenticated router and a separate public router to `createAuthenticatedApiApp()`. In `createApiApp()`, the authenticated middleware is mounted first on the entire `/api` prefix:

`application.use("/api", options.authenticatedApi.middleware, express.json(...), options.authenticatedApi.router)`

Only after that middleware does the app mount the general JSON parser and `options.publicRouter`. The public storefront and buyer-order-case routers define endpoints under `/api/public/...`. The inspected `createWebSessionAuthMiddleware()` does not exempt `/api/public`; it immediately returns 401 when no web-session cookie is present.

The server composition makes the impact clear:

- Default startup uses `app` from `src/api/app.ts` without a public router.
- When `RINOVYX_AUTHENTICATED_API_ENABLED` is enabled, `src/server.ts` uses `createRinovyxAuthenticatedApiApp()`, which mounts the public router—but the earlier `/api` session middleware intercepts its requests before they reach it.

Therefore, the inspected server composition has no mode in which the public storefront/order-intent and buyer-case API routes are both mounted and reachable without an OIDC web session. The route-level tests mount the public router alone. The newer direct-settlement PostgreSQL integration test also mounts the public router directly, not through `createRinovyxAuthenticatedApiApp()`; it does not cover this composition defect.

**Required remediation:** mount public routes before the protected `/api` middleware, or explicitly separate public and authenticated API prefixes. Preserve the security-BFF-before-body-parser rule and the authenticated middleware-before-protected-body-parser rule. Add a composition-level test proving public endpoints work without a web session under their own token/rate-limit controls, while protected endpoints remain 401/CSRF-gated.

### F-13 — Legacy buyer receipt/token functions: privilege revocation is implemented and PostgreSQL-tested

**Severity:** P1 security/lifecycle issue  
**Status:** Remediated in code and covered by PostgreSQL integration assertions at code head `ce888b7b07069f0473b467bc7478dfbfda563ee5`

At the earlier snapshot, Migration 054's `rinovyx_confirm_public_order_receipt(bytea)` and Migration 065's buyer token status function remained SECURITY DEFINER and executable by PUBLIC even though the corresponding V1 HTTP route returned 404.

The active V1 branch now includes Migration 080, which revokes PUBLIC and `infinyx_app` execution from the legacy public storefront order-submit, buyer receipt confirmation, buyer token status and buyer receipt-evidence functions. Migration 081 preserves the new encrypted direct-settlement path while revoking the old unencrypted direct-settlement function. The PostgreSQL integration test `test/security/rinovyx-buyer-private-contact.integration.test.ts` asserts that retired buyer receipt functions are not executable by PUBLIC or the runtime role, and that the encrypted order/contact functions are executable only by `infinyx_app`.

CI run #6660 passed all 10 jobs at the code head above, including the PostgreSQL integration suite.

**Residual control:** retain the fail-closed HTTP 404 regression tests and rerun the privilege suite after any future migration touching these functions. This finding is considered remediated for the audited V1 code line; it does not close F-10's separate Migration 075 PUBLIC-grant review.

### F-14 — Tenant invitation acceptance is a dormant foundation with an incomplete database privilege path

**Severity:** P2 feature-completeness / latent integration defect  
**Status:** Confirmed in inspected migrations and source entry points

Migration 003 creates `lookup_tenant_for_invitation_token(bytea)` as a `SECURITY DEFINER` function and revokes execution from PUBLIC. Across the inspected migration set through 079, no grant of EXECUTE on this function to `infinyx_app` was found.

The application contains `withInvitationTenantTransaction()`, which calls this function, and unit tests exercise the helper using a fake database. However, the inspected `src/api` tree contains no tenant-invitation API router, and the authenticated router composition does not expose an invitation-acceptance route.

**Impact:** this is not evidence of a currently mounted route outage. It is an incomplete/dormant feature boundary. If invitation acceptance is later wired through the existing helper using the normal application database role, the lookup call is expected to fail with a function permission error unless a deliberate grant is added.

**Required remediation:** either keep invitation acceptance explicitly out of the V1 supported scope and mark the helper/schema as dormant, or complete the route, grant EXECUTE only to the approved application role, and add PostgreSQL integration tests for token lookup, expiry, tenant binding, membership creation, replay and audit behavior. Do not grant the function back to PUBLIC merely to make the helper work.


## Latest concurrent V1 update — 2026-12-13

The active V1 branch continued to advance during the audit. The latest observed head is `cc75740627a87d65c3f96d6cfd71539c96de6e42`; PR #212 remains Draft, lists 105 changed files, and GitHub currently reports it mergeable. CI run #6604 is in progress. The preceding run #6598 was cancelled, and the earlier successful run #6583 applies only to SHA `5a69246b9231471968bf4ed126566451853e6dd9`, before Migration 080.

The latest branch changes include Migration 080's revocation of legacy buyer receipt/token functions, route-level retirement of the legacy buyer token status flow, and a PostgreSQL direct-settlement order-to-commission acceptance test. These are concurrent project changes; this audit did not edit or rebase the active V1 branch or any Haniyeh-labelled branch.

The current V1 code still has the public-router/session-auth ordering defect described in F-12. Migration 080 addresses the retired-function issue in F-13, but its exact-head CI and privilege behavior still need verification.


### F-15 — Seller buyer-contact endpoint previously used the broad `order.read` permission

**Severity:** P1 privacy authorization gap  
**Status:** Remediated in PR #221; exact-head CI passed.

The endpoint now requires the dedicated `order.buyer_contact.read` permission rather than the shared order-read permission. The role policy grants it to owner/admin/manager and explicitly denies it to editor/viewer. Positive and negative API tests verify that unauthorized roles are denied before the ciphertext retrieval function is called, with the denial persisted to the security audit log.

Successful PII disclosure is now also recorded as a `privileged.action` event in the same tenant transaction after decryption and before returning the response. The event records actor, tenant, order ID, purpose (`buyer_contact.read`) and correlation ID; it never includes contact values. If audit persistence fails, the transaction fails closed and the decrypted contact is not returned.

The endpoint also sets `Cache-Control: no-store`. Full CI run #49101626202 passed 10/10 jobs at exact PR head `6d49b66ff96d5e93a54b0e1deb6f354a5223d2c9`, including full unit/API tests and PostgreSQL integration.

### F-16 — Buyer-contact key rotation and lifecycle remain incomplete

**Severity:** P2 cryptographic key-management hardening  
**Status:** HKDF domain separation and field binding are now implemented in the latest observed V1 head; rotation remains a release gate.

An earlier snapshot used the raw AES key directly as the HMAC-SHA-256 key for the idempotency digest. The latest observed source `f8cf6ffddaa8e945e4fc77fbf10b65ffe74c1533` now derives a distinct digest key with HKDF-SHA-256 and a dedicated context label. AES-GCM additional authenticated data also binds each ciphertext to its field purpose (`name`, `email`, `phone`, or `notes`), and the tests now reject cross-field ciphertext swapping. These are positive changes and resolve the earlier key-separation discrepancy.

The key-operations document still correctly states that automated multi-key rotation and re-encryption are not implemented. The envelope carries a format version (`v1`) but no independent key identifier/key-ring selection mechanism.

**Required remediation:** before production data accumulates, implement a versioned key ring, dual-read/single-write rotation, controlled re-encryption, integrity verification counts and rollback-safe recovery. Keep old keys available until all records and backups that require them have expired or been re-encrypted. Continue to treat production secret provisioning, offline recovery and assigned key ownership as release gates.


### F-17 — Buyer-contact encryption migration has an explicit existing-data deployment gate

**Severity:** P1 release/operations gate  
**Status:** Confirmed in Migration 081 and the key-operations document

Migration 081 aborts if `rinovyx_private_buyer_contacts` contains any rows. This prevents silently leaving historical plaintext contact records behind when the new ciphertext columns and redaction constraints are installed. The key-operations document correctly says those rows must be processed through a separately approved offline, key-controlled migration.

**Impact:** a normal forward migration is safe only when the private-contact table is empty. If pilot or production data exists, deployment will fail until an approved offline migration procedure has been executed and verified. Do not remove the guard or discard historical contact records to force the migration through.

**Required remediation:** before any environment with existing buyer contacts is upgraded, prepare an offline encryption-and-verification procedure with row counts, integrity checks, rollback/recovery evidence and an explicit data-owner approval. Confirm that backups and the corresponding encryption key are recoverable together.

### F-18 — Browser E2E workflow did not cover the active V1 feature/integration branches

**Severity:** P2 test-coverage gap  
**Status:** Remediated in PR #223; exact Browser E2E and full CI passed.

The dedicated `.github/workflows/rinovyx-browser-e2e.yml` workflow now includes the active V1 feature branch and its integration target in both push and pull-request filters. A dedicated remediation branch was used to verify the workflow before merge.

Enabling the workflow exposed stale assumptions in the browser suite and one real mobile UI defect:
- The campaign funnel assertion expected the old label `سرنخ` while the dashboard correctly renders `فرصت`.
- The product creation scenario omitted the required category selection.
- The E2E mock intercepted a retired sales endpoint instead of the current marketing reply-suggestion endpoint.
- The mock and test expected a direct order status transition to `fulfilled`, while the application correctly models fulfilment as separate staged state: `not_started → preparing → dispatched → completed`.
- The mobile product action row did not wrap its controls, producing horizontal overflow at a 375px viewport. The UI now wraps and constrains these controls; the overflow assertion remains enabled and strict.

Both Browser E2E runs passed on exact head `6e5f9e32f8f47764fd9b1b677012f5ed3a1fb6c0` (runs #49104088694 and #49104099618). Full CI run #49104099639 passed all 10 jobs, including the Node 22/24 cross-platform matrix, PostgreSQL RLS, 79-migration historical upgrade, dependency audit and Keycloak/OIDC integration.

**Residual control:** retain the workflow filters and browser assertions; ensure the integration candidate SHA receives the browser E2E check before promotion.

### F-19 — Repository governance has substantial branch and pull-request accumulation

**Severity:** P2 engineering governance and reviewability  
**Status:** Confirmed from paginated GitHub API listings on 2026-12-13

The repository currently has **279 branches** and **147 open pull requests**. Of the open PRs, **143 are Draft** and **105 had not been updated since 2026-12-06**. The repository has six workflow files, several with explicit branch allowlists that reflect older product and Core Engine lines.

This does not prove that every old branch or PR is obsolete: some are historical review chains, dependencies or intentionally parked work. It does establish that a new engineering team cannot reliably infer the active source of truth from the open PR/branch list alone.

**Required remediation:** create a branch/PR register that classifies each active line as current, dependency, superseded, historical or owner-confirmation-required; identify canonical integration and release branches; record owners and downstream dependencies; and close/delete only after explicit owner approval. Do not bulk-delete branches or close PRs as a cleanup shortcut.

## Concurrent V1 engineering update — 2026-12-13 (latest observed snapshot)

The active V1 branch advanced through the buyer-contact encryption work and is now observed at `9a212c51b2426a11bdb5cc3fdb8ef15cad9c79e2`. It contains Migration 081, application-boundary AES-256-GCM encryption for buyer contact fields, a consent-gated seller contact endpoint, PostgreSQL integration coverage for ciphertext persistence and retrieval, and a buyer-contact key-operations document. The latest commit updates the historical migration upgrade count to 78.

The key-operations document marks production key provisioning, offline recovery, rotation ownership and seller UI wiring as release gates. The active V1 PR #212 remains Draft. CI run #6647 was queued for the latest observed head when this update was recorded; earlier runs were cancelled as the branch advanced. Do not treat those cancelled runs as validation of Migration 081.

This audit branch did not modify the active V1 feature branch, the integration branch, or any branch currently being used by Haniyeh. All findings are based on inspected repository source and configuration; they are not a claim that a production deployment or independent external penetration test has occurred.


### Latest buyer-contact security delta — exact observed head

At V1 head `f8cf6ffddaa8e945e4fc77fbf10b65ffe74c1533`, the implementation additionally binds AES-GCM ciphertext to the field purpose and uses HKDF-SHA-256 to derive the idempotency digest key. The latest test explicitly checks that a ciphertext created for `name` cannot be decrypted as `email`. This supersedes the earlier key-derivation mismatch observation; key rotation and the broad `order.read` authorization remain open.


### F-20 — Production activation is intentionally blocked; only private validation is permitted

**Severity:** P1 release gate (intentional containment)  
**Status:** Confirmed in `src/core/config.ts`, server bootstrap and production-readiness policy

The configuration schema rejects `RINOVYX_AUTHENTICATED_API_ENABLED=true` when `NODE_ENV=production`. Production also remains loopback-only. The authenticated business API is therefore intentionally restricted to local/private development and the separately configured `private-staging` mode. The staging runtime document states that no provider, account, database or service has been selected/provisioned, and the production-readiness register remains NOT PRODUCTION-READY.

This is a positive containment control, not a defect to remove casually. It means the repository must not be presented as deployable for public customer traffic today.

**Required remediation:** retain the block until staging has been provisioned and accepted, all P1/P2 release gates are resolved, independent security review is complete, and a separate production deployment design and approval are recorded. Do not weaken the production guard merely to make a deployment start.

### F-21 — Environment onboarding template did not represent the private authenticated runtime

**Severity:** P2 engineering onboarding/operations gap  
**Status:** Remediated in PR #222; exact-head CI passed.

The root `.env.example` now includes safe local defaults and a documented, commented configuration contract for private authenticated runtime and Private Staging: absolute audit database path, deployment mode, PostgreSQL TLS, OIDC endpoints/client, MFA ACR/AMR and max age, API audience, three independent 32-byte session/transaction/rate-limit keys, and the separate buyer-contact encryption key. All secret values remain placeholders and authenticated API stays disabled in the active local defaults.

The staging runtime guide now explicitly documents MFA requirements and the buyer-contact encryption secret. A config test verifies that the template continues to document every required setting. CI run #49102040427 passed all 10 jobs on exact PR head `03251d022bf12a9fdb6f1df435e76210d6e0252b`, including full unit/API suites, PostgreSQL RLS, migration upgrade, dependency audit and Keycloak/OIDC integration.

No secrets, accounts, databases, providers or deployments were created.

### F-22 — The active V1 branch presented an obsolete INFINYX starter README and package identity

**Severity:** P2 repository identity and engineering-review clarity  
**Status:** Active V1 README, documentation index, and npm package metadata have verified remediation PRs #224 and #225; main-targeted PR #216 remains unmerged.

PR #224 replaces the active V1 root README with an accurate RINOVYX engineering landing page and adds `docs/README.md`. It documents the current modular-monolith architecture, concrete source areas, default-vs-authenticated runtime boundary, intentional production activation block, unprovisioned Private Staging, PostgreSQL/SQLite transaction boundaries, and explicit non-claims about payments and autonomous AI. All 10 README local links and 21 documentation-index links were verified against the exact V1 tree. CI run #49104561315 passed all 10 jobs on exact head `7e037497891902f59e5b38797e3ccce2d53b79b3`.

PR #225 changes the active V1 npm package name from `infinyx` to `rinovyx`, updates the package description to `RINOVYX AI Business Operating System`, synchronizes both root identity fields in `package-lock.json`, and adds a manifest/lockfile consistency test. CI run #49104970841 passed all 10 jobs on exact head `7a8ababf933a8014040ecc8e49caa6d6223cee66`.

Both PRs target the active V1 branch, remain Draft and unmerged, and are pending independent second review. The GitHub repository slug `infinyx` remains intentionally unchanged.

The older main-targeted brand PR #216 remains open and unmerged. Its head `fa24d8259a2bee444691ba84d9fe06d7b950473d` has a Cloudflare build comment marked Failed / Not deployed, and no GitHub Actions runs or combined statuses were returned for that head. It must not be merged until the build failure and current-main divergence are resolved.
## Latest concurrent V1 snapshot — 2026-12-13

The active V1 branch advanced to `d6807dac0526eee8ec82c826dab0414e25169114`. Its parent code head `ce888b7b07069f0473b467bc7478dfbfda563ee5` passed all 10 CI jobs in run #6660, including the Node 22/24 verification matrix, PostgreSQL historical migration upgrade, PostgreSQL RLS integration, dependency audit and Keycloak/PostgreSQL interoperability. The current head `d6807...` adds an execution-tracker documentation update; CI run #6663 was queued for that exact SHA when observed.

The tracker records the direct-settlement order-to-commission PostgreSQL acceptance journey and encrypted buyer-contact storage/retrieval as implemented and tested at the code head. It also explicitly retains the release blockers: bank-feed/reconciliation integration, privacy retention/deletion execution, key provisioning/recovery/rotation, seller-panel wiring, legal/tax opinion, production operations, backup/restore and independent review.

PR #212 remains Draft. PR #200 (engineering README/onboarding) remains Draft and targets main. PR #216 (brand/package migration) remains separate and unmerged. The audit has not modified any of those branches or merged/closed any PR.


### F-10 remediation update — latest V1 code

Migration 081 now removes the old Migration 079 PUBLIC-executable direct-settlement function from both PUBLIC and `infinyx_app`, then exposes the encrypted order-intent and ciphertext-retrieval functions only to `infinyx_app`. Migration 080 also revokes the retired buyer receipt/token functions. The remaining confirmed PUBLIC-executable group in this finding is Migration 075's buyer-order-case functions.


### F-23 — Decrypted buyer-contact response lacked an explicit no-store cache policy

**Severity:** P1 privacy hardening  
**Status:** Remediated in PR #221; exact-head CI passed.

The buyer-contact route now sets `Cache-Control: no-store` before authentication, validation or data access, so success and error responses from this endpoint are not stored by compliant HTTP caches. API tests assert the header for both successful manager access and denied editor/viewer requests. The full CI run #49101626202 passed on exact PR head `6d49b66ff96d5e93a54b0e1deb6f354a5223d2c9`.

### F-24 — AES-GCM associated data binds ciphertext to field type, but not to the buyer/order record

**Severity:** P2 cryptographic integrity hardening  
**Status:** Confirmed in the latest observed encryption implementation

The encryption module now uses AES-256-GCM and binds each field to a purpose label (`name`, `email`, `phone`, `notes`). This correctly prevents a ciphertext from being silently substituted between field types. However, the associated data does not include tenant ID, customer ID, order ID or a stable order-intent identifier.

**Risk:** a database-level row/field swap between two records of the same field type would still authenticate and decrypt successfully, potentially associating one buyer's contact details with another buyer/order. The current table and route tenant checks constrain ordinary application access, but they do not cryptographically bind a ciphertext to its owning record.

**Required remediation:** extend the authenticated encryption context to include stable record identity (at minimum tenant + customer/order identifier, or a stable order-intent digest) as AAD. Ensure the context is supplied consistently during encryption and decryption, and add tests proving that moving ciphertext across tenants, customers, orders or fields fails authentication. This can be implemented before real buyer data is stored; do not perform a casual in-place format change after data exists.

## Latest concurrent V1 snapshot — 2026-12-13 (refresh)

The active V1 branch has advanced to `8eb98ff2a46c2af5818d984915fe5f874ea2a8ea`. The two most recent commits after the last code-verification head are documentation-only: the integrated execution tracker and Iran legal/tax readiness memo. The latest code-bearing head remains `ce888b7b07069f0473b467bc7478dfbfda563ee5`, which passed all 10 CI jobs in run #6660. CI run #6671 was in progress for the latest branch head when observed. PR #212 remains Draft and mergeable according to GitHub at the time of this check.


## Final repository-state refresh — 2026-12-13

A final paginated inventory refresh changed the governance counts slightly: **281 branches** and **146 open PRs**, of which **142 are Draft** and **105 have not been updated since 2026-12-06**. These are point-in-time counts; no branches or PRs were closed or deleted by this audit.

The active V1 head is now `0788cd2839c76b714aacf04c12aa6af0c1d2f48f`. Its latest commit only reconciles the integrated execution tracker. CI run #6675 was in progress for that exact SHA. The latest code-bearing head remains `ce888b7b07069f0473b467bc7478dfbfda563ee5`, with all 10 CI jobs passing in run #6660.

PR status at this refresh:
- PR #212 — V1 implementation, Draft, GitHub reports mergeable=true.
- PR #217 — this engineering audit, Draft, GitHub reports mergeable=true.
- PR #200 — engineering README, documentation index and onboarding/review guides, Draft, targets `main`, GitHub reports mergeable=true.
- PR #216 — brand/package migration, open and not Draft, but GitHub reports mergeable=false. It remains unmerged and must not be treated as completed.


## CI completion update — exact latest V1 head

The previously queued CI run **#6675** has now completed successfully for exact active V1 head `0788cd2839c76b714aacf04c12aa6af0c1d2f48f`: **10/10 jobs passed**. The successful jobs were Dependency Security Audit; Node 22/24 verification on Ubuntu, macOS and Windows; Keycloak OIDC/PostgreSQL BFF interoperability; PostgreSQL RLS integration; and PostgreSQL historical migration upgrade.

This confirms the checks actually executed on the latest observed V1 SHA. It does **not** close the separate release blockers or the browser E2E trigger gap: the dedicated `rinovyx-browser-e2e.yml` workflow was not one of these ten jobs. PR #212 remains Draft.


## Security remediation update — PR #221 (2026-12-13)

The isolated remediation PR [#221](https://github.com/hamidyaghobi70-beep/infinyx/pull/221) is based on active V1 head `0788cd2839c76b714aacf04c12aa6af0c1d2f48f` and currently has head `6d49b66ff96d5e93a54b0e1deb6f354a5223d2c9`. It changes only ten files and remains Draft, open and mergeable. It has not been merged.

CI run #49101626202 passed all 10 jobs on the exact PR head, including Node 22/24 cross-platform matrices, full unit/API and security suites, PostgreSQL RLS integration, historical migration upgrade (79 migrations), dependency audit and Keycloak/OIDC + PostgreSQL BFF interoperability.

Remediated findings in this PR: F-10 (Migration 082 PUBLIC function grants), F-15 (buyer-contact PII permission and successful disclosure audit), and F-23 (no-store response policy). F-16 (key rotation/recovery) and F-24 (record-bound encryption AAD) remain open. PR #221 remains Draft pending independent second review; no merge or deployment occurred.


## Operations onboarding remediation — PR #222 (2026-12-13)

PR #222 updates the root environment template and staging operations guide, and adds a machine-checked template contract test. Exact head `03251d022bf12a9fdb6f1df435e76210d6e0252b` passed all 10 CI jobs in run #49102040427. The PR remains Draft and unmerged.


## PR #221 final exact-head validation update

The buyer-contact remediation PR advanced to head `9defc7d4f172649c2c674e3fcb31c4d859c2949e` to reconcile the key-operations runbook with the implementation. A fresh full CI run **#49102279964** passed all 10 jobs on that exact head. PR #221 remains Draft, open and mergeable; it is not merged or deployed and remains pending independent second review.


## Browser E2E and mobile UX remediation — PR #223 (2026-12-13)

PR #223 resolves F-18 and corrects stale browser test contracts, while fixing the real mobile horizontal-overflow defect in the product action controls. Exact head `6e5f9e32f8f47764fd9b1b677012f5ed3a1fb6c0` passed both Browser E2E runs (#49104088694, #49104099618) and all 10 full CI jobs in run #49104099639. PR #223 remains Draft and unmerged.


## Active V1 README remediation — PR #224 (2026-12-13)

PR #224 replaces the obsolete starter README and adds a V1 documentation index. All 31 local links were verified against the exact branch tree; exact head `7e037497891902f59e5b38797e3ccce2d53b79b3` passed all 10 CI jobs in run #49104561315. PR #224 remains Draft and unmerged. Package metadata migration remains open in PR #216.


## Package identity remediation — PR #225 (2026-12-13)

PR #225 updates the active V1 package manifest and lockfile to `rinovyx`, sets the product description to RINOVYX AI Business Operating System, and adds a consistency test. Exact head `7a8ababf933a8014040ecc8e49caa6d6223cee66` passed all 10 CI jobs in run #49104970841. PR #225 remains Draft and unmerged. The older main-targeted PR #216 is not merged because its Cloudflare build remains failed/not deployed and its base comparison is diverged.


## PR #223 final exact-head refresh

The PR branch received one concurrent commit (`869c1a9`) that aligns the browser mock with the source fulfillment contract: completing fulfilment sets order status to `fulfilled`. This was inspected against `src/api/rinovyx-fulfillment-router.ts` and retained; the only follow-up test change selects the remaining cancellable draft order.

Final head `54eb8d8b2c027da26eb3246b2aa7e634e8a0f250` passed both Browser E2E runs (#49105329444 and #49105339698) and all 10 full CI jobs in run #49105339683. PR #223 remains Draft and unmerged.
