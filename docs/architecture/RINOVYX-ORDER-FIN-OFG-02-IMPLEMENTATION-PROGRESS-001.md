> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX OFG-02 — Non-Production Implementation Progress Report

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-IMPLEMENTATION-PROGRESS-001`
- Revision: `R1.0.0`
- Status: `CALCULATION + EVIDENCE ORCHESTRATION VERIFIED — PERSISTENCE/API NOT IMPLEMENTED — NOT RELEASE-READY`
- Work branch: `feature/rinovyx-ofg-02-calculation-engine`
- Design baseline: `42c39e2c1702a93a5e093343f2e0cc7857821cb3`
- Branch comparison: use the live GitHub compare against the design baseline; this report does not hard-code a moving commit count.

## 1. Authorization boundary

Founder authorized OFG-02 implementation in non-production. Work is isolated on the branch above. No tests, typecheck, build, CI, database operation, production data access, backfill, RLS/grant change, provider/payment action, financial posting, merge, release or deployment was performed.

## 2. Implemented calculation kernel

Added `src/domain/rinovyx-order-financial-calculation.ts` as a pure TypeScript calculation kernel.

- Integer-only arithmetic using `bigint`; no floating-point monetary calculations.
- Explicit currency code, minor-unit exponent and calculation/policy versions.
- Bounded amount checks aligned to the OFG-01 order amount ceiling.
- Fixed-amount discount allocation using proportional largest remainder and a codepoint-stable immutable item-ID tie-break.
- Explicit ordered discount passes; duplicate stacking positions and unknown eligible item IDs are rejected.
- Explicit tax, shipping and other-charge component states; UNKNOWN and CONFLICTED fail closed.
- Evidence and policy-version requirements for known component states.
- Customer payable is calculated separately from commission-eligible net merchandise.
- Component currency/exponent must match the order.
- No implicit toman/IRR conversion, tax rate, percentage discount, stacking policy or rounding mode is invented.

The kernel remains unverified because test/compiler execution has not been authorized.

A static source review identified and corrected three deterministic-input issues without executing tests: item allocation/output lines are now canonicalized by immutable item ID; runtime component-state values are allow-listed (rather than relying only on TypeScript types); and NOT_APPLICABLE components marked payable are rejected. These are source-level changes only and remain unverified.

## 3. Persistence and compatibility design

Added:
- `RINOVYX-ORDER-FIN-OFG-02-PERSISTENCE-CONTRACT-001.md` — immutable header, item allocation evidence, charge evidence, audit evidence and exact reconciliation contract; design draft only.
- `RINOVYX-ORDER-FIN-OFG-02-COMPATIBILITY-PLAN-001.md` — now R0.3.0, specifying separate legacy and OFG-02 validator branches, transaction-safe child/header validation timing, migration 026 preservation, migration 047 forward-only evolution, and consumer boundaries.

Critical compatibility finding: migration 047 currently compares snapshot merchandise subtotal and payable total directly to legacy order columns before its legacy-version rule. Because migration 026/current order writers preserve equality of those columns, a discounted or charge-bearing OFG-02 snapshot cannot pass the existing validator. The new version branch must reconcile the OFG-02 header and child evidence without equating its gross merchandise/payable to legacy subtotal-only columns. The legacy branch must retain current behavior.

A further transaction-ordering constraint is now explicit: an immediate header trigger cannot validate child rows that have not yet been inserted. The final design must insert child evidence before the immutable header using safe deferred references, or use a deferred finalization validator. It must not make an OFG-01 snapshot mutable.

## 4. Trusted input adapter

Added `src/domain/rinovyx-order-financial-input-adapter.ts` and `RINOVYX-ORDER-FIN-OFG-02-TRUSTED-INPUT-ADAPTER-001.md` (R0.1.0). The pure adapter accepts only tenant/order-scoped persisted order-item evidence plus separately loaded trusted discount and charge-component evidence. It rejects identity/currency mismatches and discount references to items outside the order, then maps the validated evidence to the calculation kernel. It accepts no HTTP request payload and performs no database access.

The adapter is deliberately not wired to the confirmation route. The repository currently lacks approved, authoritative discount, tax, shipping and other-charge evidence sources; the current route still creates a legacy subtotal-only snapshot. Missing financial evidence must not be converted to zero. Validator evolution and persistence/RLS gates also remain open.

## 5. Deliberately not implemented

- No executable SQL migration or database operation.
- No child tables created in a database.
- No RLS/grant changes; separate Founder authorization required for new OFG-02 tables.
- No order confirmation/API integration.
- No receipt, commission, ledger, billing or payment consumer changes.
- No production data, backfill, financial posting, provider, worker, cutover, merge, release or deployment.

Migration 026 and 047 remain unchanged. Existing OFG-01 snapshots remain immutable.

## 6. Verification status

No TypeScript compiler, build, unit/integration test, migration syntax check, PostgreSQL test or CI workflow was run. No correctness or release-readiness claim is made. Test execution requires separate explicit Founder authorization.

## 7. Current disposition

- Calculation kernel: implemented, unverified; outputs net merchandise only and does not assert commission eligibility.
- Trusted input adapter: implemented as a pure module, unverified and not integrated.
- Evidence repository ports: interfaces and explicit evaluation outcome types defined; no database implementation.
- Persistence contract: design draft.
- Compatibility/validator plan: R0.3.0 design update, including legacy/OFG-02 version branches and transaction-safe child-evidence validation.
- Trusted input adapter contract: R0.1.0, design/implementation boundary recorded.
- Evidence repository ports contract: R0.2.0, with explicit evaluated-none/unavailable/conflicted outcomes.
- Database persistence and API integration: not implemented.
- RLS/grants: unchanged; separate authorization gate.
- Tests/build/typecheck/CI: not run; separate authorization gate.
- PR #177: untouched; must remain Open / Draft / Not Merged.

**Disposition: PARTIAL — NON-PRODUCTION ONLY — NOT VERIFIED — NOT READY FOR INTEGRATION.**


## 7. Latest source-only review

- Added runtime validation for component-state values.
- Enforced that NOT_APPLICABLE components cannot be payable.
- Canonicalized item-line ordering by immutable item ID so equivalent input line permutations produce a stable output ordering.
- Removed the kernel's former `commissionEligibleMerchandiseMinorUnits` output. Order calculation cannot establish actual receipt, fulfillment or campaign attribution; commission eligibility remains a separate downstream financial decision governed by those evidence sources.
- These changes were not compiled or tested. No runtime correctness claim is made.
- Latest comparison observed during this update: 16 commits ahead, 0 behind the design baseline. Branch HEAD was not inferred from the compare summary.


## 8. Commission boundary correction

The calculation result no longer exposes a field named `commissionEligibleMerchandiseMinorUnits`. The pure order calculation cannot establish actual customer funds received, fulfillment, or valid campaign attribution. Those are separate evidence gates under the approved commission policy. Net merchandise is a calculation output only; no commission accrual, assessment, posting or collection is implied.

Comparison immediately before this progress update: 18 commits ahead and 0 behind the design baseline.


## 9. Verification and evidence-mapping update — 2026-12-10

Founder subsequently authorized non-production TypeScript typecheck, build and the scoped synthetic calculation tests, including correction of code defects on this branch. This supersedes the earlier “not authorized/not run” verification statements above for the exact later verified commit only.

- GitHub Actions run #48448421802 passed on commit `58f8d70daee760da845667599c72c91b659780c0`.
- TypeScript typecheck: PASS.
- Build/compile: PASS.
- Synthetic calculation and adapter cases CALC-001..036: 36/36 PASS.
- Workflow URL: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48448421802

### Trusted evidence mapper

Added `src/domain/rinovyx-order-financial-evidence-mapper.ts` as a pure, non-database mapping boundary.

- A successful `evaluated_none` discount result remains distinct from unavailable or conflicted evidence and retains its policy version and evidence reference.
- A successful `evaluated_with_discounts` result is scoped to the locked order tenant/order.
- Unavailable or conflicted discount evaluation fails closed.
- Incomplete or conflicted tax/shipping/other component evaluation fails closed.
- A “complete” component envelope must include explicit tax, shipping and other component states.
- UNKNOWN component states are preserved and then rejected by the calculation kernel; they are never translated into zero.
- Source provenance (discount evaluation version/reference and component source version) is returned separately from the calculation context.
- The mapper does not load evidence, open a transaction, persist a snapshot, connect to the API, or establish caller authentication.

Added MAP-001..008 synthetic tests and expanded the scoped GitHub Actions workflow to include the mapper source and tests. The new workflow run is pending/not yet reported in this document; no passing result is claimed until GitHub reports it.

### Remaining boundaries

No authoritative production discount/tax/shipping/other-charge repositories exist in this work item. No database schema/migration, RLS/grants, API/order-confirmation integration, consumer migration, production data, payment, commission posting, merge, release or deployment was performed. Migration 026 and 047 and existing OFG-01 controls remain unchanged. PR #177 remains required to stay Open / Draft / Not Merged.

**Current disposition: CALCULATION KERNEL VERIFIED; EVIDENCE MAPPER IMPLEMENTED, AWAITING SCOPED CI; NO DATABASE OR ORDER-CONFIRMATION PATH ENABLED.**


## 10. Evidence-mapper CI result — 2026-12-10

GitHub Actions run #48449195652 (run 5) on the OFG-02 branch completed the following steps successfully:
- Dependency installation.
- TypeScript typecheck.
- Production TypeScript build/compile.
- Synthetic calculation, trusted adapter and evidence-mapper acceptance test step (CALC-001..036 and MAP-001..008 suite).

At the last status read, all verification steps and the scope-summary step had concluded successfully; GitHub was still completing the final checkout cleanup step. No test/build failure was reported. Run: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48449195652

The mapper remains a pure boundary only. It does not authorize or enable any database, RLS/grant, migration, API confirmation, financial posting, production, merge, release or deployment action.


## 11. Evidence orchestration verification correction — 2026-12-10

Added `src/domain/rinovyx-order-financial-evidence-orchestrator.ts`, a non-persistent application boundary that:
- Locks a draft order through an injected repository port.
- Verifies returned tenant/order/status against the transaction scope.
- Reads items, discount evaluation and component evidence sequentially.
- Passes the exact same transaction object to every repository and policy-version call.
- Maps the evidence and invokes the pure calculation kernel.
- Returns the calculation and evidence provenance only; it does not persist, confirm, post or mutate anything.

Added ORCH-001..005 tests. CI run #48449385335 confirmed typecheck and build PASS. The test step reported 48/49 passing: all 36 CALC tests and all 8 MAP tests passed; 4 of 5 ORCH tests passed. ORCH-003 exposed a test-fixture instrumentation error (the overridden fake repository method did not record its own invocation), not a production-code assertion failure. The test fixture was corrected in commit `4d70c1dac828e22ad4b905cd8234b327871e77ec`.

A fresh CI result for the corrected test commit has not yet been returned. Therefore the orchestration test suite is **NOT VERIFIED** at this point. Do not infer a green result from the earlier run. No database adapter, database operation, migration, RLS/grant change, API integration, order confirmation, production or financial activation was performed.

**Disposition: CALC KERNEL AND MAPPER VERIFIED; ORCHESTRATOR TYPECHECK/BUILD PASS, TEST FIX APPLIED, RE-VERIFICATION PENDING.**


## 12. Final evidence orchestration verification — 2026-12-10

Corrected-branch GitHub Actions run #48449516511 (run 9) completed with **SUCCESS** on the exact workflow-trigger commit `ba218aa9494f7596f72fc55efe21baef41452b8c`. The workflow checked out the latest branch tip, including the corrected ORCH-003 test fixture.

- Dependency installation: PASS.
- TypeScript typecheck: PASS.
- Production TypeScript build/compile: PASS.
- CALC-001..036: PASS.
- MAP-001..008: PASS.
- ORCH-001..005: PASS.
- Total synthetic tests: 49/49 PASS.
- Workflow: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48449516511

PR #177 was rechecked and remains Open / Draft / Not Merged. No database, migration, RLS/grant, API/order-confirmation integration, production, payment, provider, financial posting, merge, release or deployment action occurred.

**Disposition: CALCULATION KERNEL + EVIDENCE MAPPER + TRANSACTION-SCOPED ORCHESTRATION VERIFIED IN NON-PRODUCTION CI; PERSISTENCE AND API INTEGRATION REMAIN BLOCKED BY THEIR SEPARATE AUTHORIZATION AND SOURCE-POLICY GATES.**


## 13. Exact-head source and compatibility audit — 2026-12-10

Added `RINOVYX-ORDER-FIN-OFG-02-SOURCE-AUDIT-001.md` (R0.1.0), read-only audit against branch HEAD `06a0bbfc4a8202df37eb44425d1097513aa042d4`.

The audit inspected migrations 026, 041 and 047 plus the order and commission routers. It confirms:
- Migration 026 still requires legacy order total = subtotal = sum of gross item lines. These columns must retain their legacy meaning in the initial additive phase.
- Migration 047 compares snapshot merchandise subtotal and payable total to legacy order columns before its legacy-version-specific zero-component check. A version-aware validator branch is mandatory for a future discounted/charge-bearing snapshot; the existing legacy branch must remain unchanged.
- Migration 047's immediate header trigger cannot validate child evidence inserted afterward. The final persistence design must prove deferred child-to-header references or a deferred finalization validator, with commit-time completeness enforcement.
- The order GET/list currently prefers snapshot payable when present, while payment receipt and commission assessment still read `orders.total_minor_units`. Introducing a divergent OFG-02 payable before coordinated consumer compatibility would create split financial representations. The OFG-02 confirmation path must remain disconnected until that mismatch is resolved through separately approved work.
- The current evidence orchestrator passes one transaction handle through injected ports, but no concrete PostgreSQL repository exists; same-transaction and tenant authorization guarantees remain to be proven by a future adapter and integration tests.

No migration, database operation, RLS/grant change, API integration, receipt/commission cutover or production operation occurred. Migration 026, 041 and 047 remain unchanged.

**Current verified disposition:** CALC-001..036, MAP-001..008 and ORCH-001..005 pass in non-production GitHub Actions (49/49). Calculation, mapping and orchestration are verified as pure/injected application code. Persistence, real database evidence loading, order confirmation, receipt compatibility and commission compatibility are not implemented.

**Next work:** finalize the logical persistence/validator design, prove transaction ordering and idempotency, complete the full writer/reader inventory, and prepare the exact authorization package for new-table RLS/grants before any executable migration or database work.


## 14. Authenticated transaction hardening and final synthetic CI — 2026-12-10

The orchestration boundary and repository ports were hardened after read-only review found that the former structural transaction object (`tenantId`, `orderId`, `transactionId`) could be fabricated by a caller.

Changes:
- Evidence ports now accept the repository's genuine `TenantTransaction` type.
- The orchestrator verifies `isAuthenticatedPrincipal(principal)` and calls `getTenantTransactionContext(transaction, principal)`; tenant identity is derived only from the internal transaction-context registry.
- The order ID is separately validated as a UUID.
- The exact same live transaction object is passed to all repository reads and policy-version methods.
- A forged transaction, copied/forged principal, invalid order UUID, missing draft order or cross-tenant returned order is rejected before calculation.
- Port documentation now states that the future caller must still enter through `runAuthorizedTenantOperation`; transaction authenticity alone does not grant an order permission.

The first verification attempt exposed a malformed control-character regex and then fixture/assertion mistakes in the modified test suite. These were corrected. The successful final run below is the only verification result for the hardened code:

- GitHub Actions run #48450986083 completed **SUCCESS** on commit `3975f1f3ae176e8d2cee7f44030807f5e47b5062`.
- Dependency installation: PASS; zero vulnerabilities reported by npm audit in this run.
- TypeScript typecheck: PASS.
- Production TypeScript build/compile: PASS.
- CALC-001..036: PASS.
- MAP-001..008: PASS.
- ORCH-001..005: PASS.
- Total synthetic tests: **49/49 PASS**.
- Workflow: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48450986083

The synthetic orchestration tests use the actual `withTenantTransaction` wrapper with a fake SQL client. They verify the internal transaction-context registry and same-object propagation, but they are not PostgreSQL/RLS integration tests.

No concrete PostgreSQL repository, migration, database operation, RLS/grant change, order API integration, receipt/commission consumer change, production data, payment, financial posting, merge, release or deployment was performed. PR #177 remains required to stay Open / Draft / Not Merged.

**Current disposition:** calculation kernel + trusted mapper + authenticated transaction-scoped orchestration are verified as non-production application code. Persistence schema, concrete PostgreSQL evidence repository, order confirmation, RLS/grants and consumer compatibility remain gated.


## 15. Persistence authorization package prepared — 2026-12-10

Added `RINOVYX-ORDER-FIN-OFG-02-PERSISTENCE-AUTHORIZATION-REQUEST-001.md` (R0.1.0). It defines the exact next permission boundary:

1. Prepare forward-only migration 048 and its version-aware validator.
2. Configure RLS and least-privilege grants on the five new OFG-02 child tables only; do not alter existing-table RLS/grants.
3. Apply the migration only to a disposable synthetic PostgreSQL database and run the scoped database/RLS integration suite.

The request explicitly excludes API/order-confirmation integration, order read/receipt/commission consumer changes, tax/discount/currency policy decisions, production data, payment, financial posting, merge, release and deployment.

**Pause point:** all currently authorized non-database OFG-02 work is complete for this stage. No migration source, database operation or new-table RLS/grant change has been made. Awaiting the specific Founder authorization recorded in the request document.



## 16. Founder authorization received — bounded persistence implementation — 2026-12-10

Founder explicitly approved the persistence authorization request in chat (“مجوز صادره”). This approval is recorded with the following exact scope:

- Implement forward-only migration 048 and the required additive non-production schema/validator code.
- Enable and FORCE RLS, create tenant-isolation policies, and grant least privilege only on the five new OFG-02 child evidence tables.
- Apply the migration only to a disposable synthetic PostgreSQL database and run database/RLS integration tests.

Explicit exclusions remain in force: no change to RLS/grants on existing tables; no edits to migrations 026, 041 or 047; no API/order-confirmation integration; no order GET/list, receipt or commission consumer changes; no tax/discount/currency policy decisions; no production data, payment, financial posting, provider activation, merge, release or deployment. PR #177 must remain Open / Draft / Not Merged.

This entry records the authorization; it does not claim the migration or database tests have already been completed. Implementation must stop if exact PostgreSQL trigger/FK/RLS semantics cannot be proven without weakening legacy protections.


## 17. OFG-02 persistence migration and PostgreSQL verification — 2026-12-10

Migration 048 is implemented as a forward-only additive migration. It adds OFG-02 snapshot metadata, five immutable child-evidence tables, deferred child-to-header references, a version-aware snapshot validator, and an append-after-header guard. The legacy `legacy-subtotal-only-v1` branch preserves the migration 047 currency/order/amount checks and zero-component requirements. Migrations 026, 041 and 047 were not edited.

Only the five new child tables receive ENABLE + FORCE RLS, tenant-context policies, and `infinyx_app` SELECT/INSERT privileges. PUBLIC privileges are revoked; app-role UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER are revoked. Existing snapshot-table RLS/grants are not altered.

Disposable PostgreSQL 16 verification passed on commit `968a63d366d1a6ac6f5846814343a424b4bca0a6`:
- Complete migration chain including migration 048: PASS.
- Migration JavaScript syntax: PASS.
- TypeScript typecheck and build: PASS.
- PostgreSQL persistence + legacy compatibility suites: 7/7 tests PASS (5 OFG-02 persistence/RLS tests; 2 OFG-01 legacy snapshot tests).
- Verified child-before-header insertion and header reconciliation; tenant isolation; forced RLS and SELECT/INSERT-only privileges on all five new tables; rejection of evidence appended after header creation; immutable update/delete rejection.

CI run: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48453451871

Verification was limited to a disposable synthetic PostgreSQL 16 service. No production database/data, real customer data, API/order-confirmation integration, receipt/commission consumer cutover, payment, financial posting, merge, release or deployment was performed. PR #177 remains Open / Draft / Not Merged.

**Next gate:** source-level independent review of migration 048 and test coverage, then a separate Founder decision for any API/consumer integration. This verification does not authorize production use or financial activation.


## 17. OFG-02 persistence migration and PostgreSQL verification — 2026-12-10

Founder-authorized persistence scope has now been implemented and verified on a disposable PostgreSQL 16 service.

Implementation:
- Added forward-only migration `048_rinovyx_order_financial_evidence.cjs`.
- Added five append-only child evidence tables: item allocations, discount evaluations, per-item discount allocations, payable charge components, and calculation audit/provenance.
- Added composite tenant/order/snapshot and frozen-order-item foreign keys; child-to-header references are deferred so children can be inserted before the immutable header.
- Extended the snapshot validator with an explicit legacy branch and a separate OFG-02 branch. The legacy subtotal-only checks remain intact; OFG-02 reconciles frozen items, discount evaluations and allocations, charge components, currency/exponent and audit evidence.
- Added immutable UPDATE/DELETE guards and a pre-header insertion guard so evidence cannot be appended after its snapshot header.
- Enabled and FORCEd tenant RLS on the five new child tables. `infinyx_app` receives SELECT/INSERT only; UPDATE/DELETE/TRUNCATE and other table privileges are revoked. Existing-table RLS/grants were not modified.
- Added PostgreSQL integration coverage for valid deferred child-before-header insertion, header reconciliation, tenant isolation, post-header append rejection, immutability and least-privilege grants.

Verification on exact tested commit `968a63d366d1a6ac6f5846814343a424b4bca0a6`:
- GitHub Actions run #48453451871: **SUCCESS**.
- Full migration chain through migration 048 on disposable PostgreSQL 16: PASS.
- Migration JavaScript syntax checks: PASS.
- TypeScript typecheck and build: PASS.
- OFG-02 persistence/RLS tests: 5/5 PASS.
- OFG-01 legacy snapshot compatibility tests: 2/2 PASS.
- Total PostgreSQL integration tests in this workflow: **7/7 PASS**.
- npm audit in this run: zero vulnerabilities reported.
- Workflow: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48453451871

The database was an ephemeral CI service populated only with synthetic fixtures and discarded with the job. No production database or customer data was accessed. No order confirmation/API wiring, order GET/list changes, receipt/commission consumer cutover, payment, financial posting, provider activation, merge, release or deployment occurred. PR #177 remains Open / Draft / Not Merged.

**Current disposition:** OFG-02 calculation code and the bounded persistence layer have passed their authorized synthetic and PostgreSQL verification. The application does not yet create OFG-02 snapshots in the order-confirmation path; consumer integration and any financial cutover remain separate, unapproved work.


## 18. OFG-03 consumer compatibility audit — 2026-12-10

A read-only source audit was completed after OFG-02 persistence verification. Added `RINOVYX-ORDER-FIN-OFG-03-CONSUMER-COMPATIBILITY-AND-AUTHORIZATION-REQUEST-001.md` (R0.1.0).

Verified source findings:
- Order confirmation still creates `legacy-subtotal-only-v1` snapshots and does not invoke OFG-02 evidence orchestration.
- Order GET/list already prefers snapshot payable and falls back to legacy subtotal.
- The payment-receipt route and migration 041 still validate against `orders.total_minor_units`.
- Commission assessment still uses `orders.total_minor_units` as eligible net, despite DEC-FIN-02 requiring discounted net merchandise actually collected and excluding separately identified tax/shipping.
- Commission assessment remains gated by fulfilled status, campaign attribution, seller receipt and an effective rate; it fails closed without a rate.
- Receipt `received_at + 24 hours` remains database-owned; the outbox is dormant.

**Compatibility conclusion:** an OFG-02 payable amount may differ from legacy `orders.total_minor_units`. Integrating confirmation alone would create a split representation between order reads, payment receipts and commission assessment. These consumers must be updated as one separately authorized package. No API, receipt, commission, migration 041, or consumer code was changed in this audit.

The new OFG-03 request defines the next policy decisions and proposed implementation boundary, including a forward-only migration 049, order-confirmation evidence integration, receipt snapshot provenance, commission net-merchandise provenance and disposable end-to-end tests. Discount, tax, shipping/other-charge and currency policy inputs remain unresolved; UNKNOWN/CONFLICTED evidence must continue to block OFG-02 COMPLETE snapshots.

PR #177 was rechecked: Open / Draft / Not Merged. No merge, release, deployment, production data, provider, payment or worker activation occurred.

**Current disposition:** OFG-02 persistence is verified; consumer integration is the next hold point. Await Founder decisions on Section 4 and separate authorization for the bounded Section 5 package in the OFG-03 request.


## 19. Founder decision and OFG-03 implementation authorization — 2026-12-10

Founder approved DEC-OFG-03-01:
- Discounts, tax, shipping and other charges are not assumed or estimated without authoritative auditable sources.
- UNKNOWN values are never defaulted to zero.
- Orders missing required financial evidence cannot receive COMPLETE OFG-02 snapshots.
- Legacy processing is allowed only with its existing subtotal-only meaning and no additional financial components.

Founder separately approved the bounded OFG-03 implementation package:
1. Order-confirmation integration with trusted evidence loading/persistence in one authenticated tenant transaction.
2. Forward-only migration 049 and receipt-route/validator compatibility: legacy receipts retain legacy semantics; OFG-02 receipts reconcile to snapshot payable and currency, with provenance.
3. Commission assessment compatibility: OFG-02 eligible net merchandise comes from reconciled immutable item/discount allocation evidence, with snapshot/calculation provenance; preserve fulfilled, campaign, receipt and effective-rate gates.
4. Typecheck/build, focused and synthetic end-to-end tests, and migration 049 integration tests on disposable synthetic PostgreSQL.

Strict exclusions:
- No production data/database, backfill, production migration, provider/payment, refunds, financial posting or collection.
- No worker/scheduler/outbox activation.
- No change to existing-table RLS/grants or tenant security policies.
- No commission-rate provisioning or invention of tax/discount/currency policy.
- No merge, release, deployment, production cutover or activation.
- Do not edit migrations 026, 041, 047 or 048; migration 049 must be additive and forward-only.
- Do not rewrite historical snapshots, receipts, assessments or ledger entries.
- PR #177 must remain Open / Draft / Not Merged.

Implementation is authorized but not yet complete or verified. Work must stop if an existing-table RLS/grant change, unapproved financial policy, production operation, or weakening of legacy invariants is required.

Decision record: `RINOVYX-ORDER-FIN-OFG-03-CONSUMER-AUTH-001`, revision R0.2.0.


## 20. OFG-03 consumer implementation and first verification — 2026-12-10

Implemented on the non-production OFG-02 work branch under the Founder-approved scope:

- Added forward-only migration `049_rinovyx_order_financial_consumer_provenance.cjs`.
- Added nullable immutable financial snapshot/calculation provenance to new payment receipts and commission assessments, preserving historical rows with NULL provenance.
- Receipt validation now preserves the legacy amount/currency branch and validates snapshot-linked receipts against the exact snapshot payable, currency, calculation version and COMPLETE status for non-legacy OFG-02 snapshots.
- Receipt route now reads the locked order's snapshot and records snapshot payable/provenance; database-owned `received_at + 24 hours`, idempotency and dormant outbox behavior remain unchanged.
- Commission route now binds assessments to the snapshot. Legacy subtotal-only orders use their legacy net merchandise amount; non-legacy OFG-02 assessments require a COMPLETE snapshot and reconciled per-item net-merchandise allocations. Missing/mismatched allocation coverage fails closed.
- Migration 049 adds a database trigger to verify new commission-assessment provenance and reconcile OFG-02 eligible net merchandise to item-level allocation evidence. Historical assessments remain untouched.
- Order confirmation intentionally remains on the existing `legacy-subtotal-only-v1` path while V0.1 has no authoritative discount/tax/shipping/other-charge evidence source. No unsupported OFG-02 COMPLETE snapshot is created. This is the required DEC-OFG-03-01 fail-closed behavior, not a silent zero assumption.
- Migration 049 is included in migration syntax validation and the disposable PostgreSQL workflow.

Verification:
- Run #48454567818 completed SUCCESS on checked-out branch head `998749e9ed85669f1b04c12857ccc6da01fc76c7`: full migration chain including 049, migration syntax, TypeScript typecheck/build, and existing OFG-01/OFG-02 PostgreSQL tests (7/7) passed. Workflow: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48454567818
- Run #48454773373 completed SUCCESS after the receipt completeness validator update: migration syntax, full disposable PostgreSQL migration chain, TypeScript typecheck/build and existing PostgreSQL tests passed. Workflow: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48454773373
- Added a further PostgreSQL integration test for snapshot receipt payable provenance and commission net-merchandise provenance. Its exact-head run #48454811970 is pending/in progress; no passing result is claimed for this new test yet.

No production database/data, provider/payment, refund, financial posting, worker activation, existing-table RLS/grant change, merge, release or deployment was performed. PR #177 remains Open / Draft / Not Merged.

**Disposition: implementation in progress; migration 049 and consumer code compile and the migration chain passes; the newly added OFG-03 provenance integration test remains pending.**


## 21. OFG-03 receipt-to-assessment provenance hardening — 2026-12-10

A final source review identified that commission assessment must not merely find any receipt; for OFG-02 it must require a receipt tied to the exact same financial snapshot and calculation version. The implementation was hardened accordingly:

- Commission API now loads receipt snapshot/version/amount/currency provenance.
- Non-legacy OFG-02 assessment fails closed unless the receipt references the same snapshot and calculation version.
- Migration 049's commission-assessment trigger independently requires a matching full-payment receipt: for OFG-02, same snapshot/version/payable/currency; for legacy, the existing legacy amount/currency semantics remain accepted, including historical NULL provenance.
- Assessment trigger continues to verify COMPLETE status and item-allocation net-merchandise reconciliation for OFG-02.

The new PostgreSQL integration test added in section 20 validates:
- Matching OFG-02 receipt payable and provenance are accepted.
- A receipt with an amount different from snapshot payable is rejected.
- A commission assessment with net merchandise equal to item allocation evidence is accepted.
- A commission assessment with a gross/payable amount instead of net merchandise is rejected.

Latest verification run #48454989490 completed **SUCCESS** on exact checked-out branch commit `3115dfadb88e5d80e98cb35238376b1b0e5c43bc`:
- npm ci and npm audit: PASS; zero vulnerabilities reported.
- Migration JavaScript syntax: PASS.
- Full migration chain through 049 on disposable PostgreSQL 16: PASS.
- TypeScript typecheck: PASS.
- TypeScript build: PASS.
- PostgreSQL integration: **8/8 PASS** (2 OFG-01 snapshot compatibility tests + 5 OFG-02 persistence/RLS tests + 1 OFG-03 receipt/commission provenance test).
- Workflow: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48454989490

This CI verifies migration behavior and database constraints with synthetic fixtures. It does not exercise authenticated HTTP route end-to-end behavior or a live commission-rate/ledger posting path. No production data/database, provider/payment, financial posting, worker activation, existing-table RLS/grant changes, merge, release or deployment occurred. Order confirmation remains on the legacy subtotal-only path because DEC-OFG-03-01 does not permit unsupported financial inputs to be invented; no OFG-02 COMPLETE snapshot is emitted without authoritative complete evidence.

**Disposition: bounded OFG-03 consumer code and migration 049 pass typecheck/build and disposable PostgreSQL integration tests. Authenticated API route E2E tests, production source adapters, and any future OFG-02 confirmation activation remain separate work.**


## 22. Legacy receipt/commission regression test added — 2026-12-10

Added a second PostgreSQL integration scenario creating a synthetic legacy subtotal-only order, its immutable legacy snapshot, a full-payment receipt and a commission assessment. It verifies that the legacy receipt amount and legacy net-merchandise commission basis remain equal to the subtotal, while the new provenance fields can be stored for newly recorded legacy receipts.

- Test file: `test/security/rinovyx-ofg02-persistence.integration.test.ts`.
- Exact-head workflow #48455169535 completed **SUCCESS** on commit `fa2d545b0905f7ab93758ec4c32f86053a21a716`.
- Full migration chain through 049: PASS.
- Migration syntax, TypeScript typecheck and build: PASS.
- PostgreSQL integration tests: **9/9 PASS** across the two targeted test files, including OFG-01 legacy snapshot compatibility, OFG-02 persistence/RLS, OFG-03 receipt/commission provenance and legacy subtotal-only receipt/commission compatibility.
- npm audit: zero vulnerabilities reported.
- Workflow: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48455169535

**Disposition: migration 049, consumer provenance logic and synthetic PostgreSQL regression coverage are verified on the exact current code commit. Authenticated API route E2E tests and future authoritative OFG-02 input-source activation remain separate work.**
