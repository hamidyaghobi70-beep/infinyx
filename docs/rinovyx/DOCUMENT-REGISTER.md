# RINOVYX Document Register

**Branch:** `docs/rinovyx-documentation-reorganization`  
**Baseline:** `main` at `c665efefdbc257b045d39fd8e5a808db700a52c8`  
**Initial imported source snapshot:** `a822257c4fd3bc3f119e199c0e299d393fc8fa1c` (merged PR #155)

This register distinguishes imported historical artifacts from newly prepared audit/design records. Import or registration does not itself confer technical approval or implementation authorization.

## 00 — Governance
- `00-governance/RINOVYX-BRAND-TRANSITION-AND-NAMING-POLICY-001.md` — **FOUNDER APPROVED — DOCUMENTATION TRANSITION AUTHORIZED**; source blob `1889644a843e2f08ed2ca380434a4ec682d081f4`.

## 01 — Product
- `01-product/RINOVYX-MVP-DOMAIN-MODEL-AUTHORIZATION.md` — IMPORTED — STATUS UNVERIFIED.
- `01-product/RINOVYX-MVP-PRODUCT-ROADMAP.md` — IMPORTED — HISTORICAL; superseded as forward planning reference by R0.2.
- `01-product/RINOVYX-MVP-ROADMAP-RECONCILIATION-001.md` — IMPORTED — HISTORICAL; superseded as forward planning reference by R0.2.
- `01-product/RINOVYX-REVENUE-FIRST-MVP-ROADMAP-R0.2.md` — **DRAFT — PENDING FOUNDER REVIEW**.
- `01-product/RINOVYX-LEAN-OPERATING-REVENUE-MODEL.md` — **DRAFT — NOT APPROVED FOR PRODUCTION**; source blob `e8906c60b2e6dcb3cc5b2bab7c75095fefc10849`.

## 02 — Architecture
- `02-architecture/RINOVYX-MVP-DOMAIN-IMPLEMENTATION-PLAN.md` — IMPORTED — STATUS UNVERIFIED.
- `02-architecture/RINOVYX-MVP-END-TO-END-TESTING-PHASE-2.md` — IMPORTED — STATUS UNVERIFIED.
- `02-architecture/RINOVYX-MVP-INTEGRATION-AUDIT-PHASE-1.md` — IMPORTED — STATUS UNVERIFIED.
- `02-architecture/RINOVYX-MVP-PHASE-0-API-PERMISSION-CONTRACTS.md` — IMPORTED — STATUS UNVERIFIED.
- `02-architecture/RINOVYX-ORDER-MANAGEMENT-MVP-CONTRACT.md` — IMPORTED — STATUS UNVERIFIED.
- `02-architecture/RINOVYX-PRIVATE-ALPHA-INTEGRATION-DESIGN.md` — IMPORTED — STATUS UNVERIFIED.
- `02-architecture/RINOVYX-STORE-DASHBOARD-MVP-CONTRACT.md` — IMPORTED — STATUS UNVERIFIED.
- `02-architecture/RINOVYX-IDENTITY-SESSION-REVOCATION-REMEDIATION-DESIGN-R0.1.md` — **TECHNICAL DESIGN — NOT IMPLEMENTED**.
- `02-architecture/RINOVYX-DATABASE-RUNTIME-LEAST-PRIVILEGE-REVIEW-R0.1.md` — **READ-ONLY AUDIT FINDINGS — REMEDIATION REQUIRED**.

## 03 — Infrastructure
- `03-infrastructure/RINOVYX-DOMAIN-001.md` — REGISTERED — IMPLEMENTATION PENDING; domain/holder details are Founder-reported and registry verification remains pending.

## 04 — Operations
- `04-operations/RINOVYX-PRIVATE-PILOT-RUNTIME-BOOTSTRAP-001.md` — **DRAFT IMPLEMENTATION DESIGN — NOT MERGED / NOT RELEASE-APPROVED**; imported from `feat/rinovyx-private-pilot-runtime-bootstrap`, source blob `528adfd287cf530dbba800427d927606909469e3`.
- `04-operations/RINOVYX-DATABASE-ROLLBACK-RECOVERY-POLICY.md` — IMPORTED — STATUS UNVERIFIED.
- `04-operations/RINOVYX-MVP-ROUTE-INTEGRATION-REVIEW-001.md` — IMPORTED — STATUS UNVERIFIED.
- `04-operations/RINOVYX-STAGING-RUNTIME-001.md` — IMPORTED — STATUS UNVERIFIED.
- `04-operations/RINOVYX-OPS-PRIVATE-STAGING-001-R0.5.md` — **FOUNDER-APPROVED DOCUMENT — IMPLEMENTATION NOT AUTHORIZED**.
- `04-operations/RINOVYX-PRIVATE-STAGING-READINESS-MATRIX-R0.1.md` — **READ-ONLY READINESS ASSESSMENT — HOLD; NOT PROVISIONED / NOT DEPLOYED**.

## 05 — Finance
- `05-finance/RINOVYX-COMMISSION-DISPUTE-R0.1.md` — IMPORTED — STATUS UNVERIFIED.
- `05-finance/RINOVYX-DAILY-SETTLEMENT-AND-SUSPENSION-POLICY-R0.2.md` — IMPORTED — DRAFT FOR CONTRACT / LEGAL / ACCOUNTING REVIEW; financial execution NOT AUTHORIZED.
- `05-finance/RINOVYX-FINANCIAL-ADJUSTMENT-R0.1.md` — IMPORTED — STATUS UNVERIFIED.
- `05-finance/RINOVYX-SETTLEMENT-RUNTIME-API-R0.1.md` — IMPORTED — STATUS UNVERIFIED.
- `05-finance/RINOVYX-SUSPENSION-RUNTIME-R0.1.md` — IMPORTED — STATUS UNVERIFIED.
- `05-finance/RINOVYX-COMMISSION-RATE-POLICY-R0.1.md` — **DRAFT FOR CONTRACT / LEGAL / ACCOUNTING REVIEW**; source blob `b29a80a2bb983874dfb9a9e5360fba744f8f15cb`.
- `05-finance/RINOVYX-COMMISSION-SETTLEMENT-SUSPENSION-POLICY-CODE-RECONCILIATION-R0.1.md` — **READ-ONLY AUDIT — OPEN FINDINGS**.

## 99 — Archive
- `99-archive/RINOVYX-BRAND-ASSET-REGISTER-001-HISTORICAL.md` — **HISTORICAL / SUPERSEDED**; original register incorrectly states `rinovyx.ir` is not verified as purchased; superseded by `03-infrastructure/RINOVYX-DOMAIN-001.md`; source blob `0a4efc7d9ea3772854a98e4ee2aa47fd65b2cf5f`.
- `99-archive/RINOVYX-DAILY-SETTLEMENT-AND-SUSPENSION-POLICY-R0.1.md` — **HISTORICAL / SUPERSEDED BY R0.2**; preserved for decision history; source blob `22f50aa5adc4283c02909fbcc4dea802b3b01b82`.

## 06 — Security
- `06-security/RINOVYX-SECURITY-HARDENING-PRIVATE-ALPHA-PHASE-3.md` — IMPORTED — STATUS UNVERIFIED.

## 08 — Audits
- `08-audits/RINOVYX-DOCUMENTATION-AND-PROJECT-BASELINE-R0.1.md` — **DOCUMENTATION BASELINE — READ-ONLY; NOT A RELEASE APPROVAL**; consolidated snapshot dated 2026-12-06.
- `08-audits/RINOVYX-RELEASE-READINESS-AND-OPEN-FINDINGS-R0.1.md` — **CONSOLIDATED READ-ONLY REVIEW; RELEASE HOLD**.
- `08-audits/RINOVYX-EXTERNAL-IDENTITY-SESSION-REVOCATION-AUDIT-038-R0.1.md` — **INDEPENDENT TECHNICAL AUDIT — PASS WITH OPERATIONAL PRECONDITIONS**; exact reviewed commit `6c317d6a4ff815a030718caac1d457bf6e6826b8`; remediation remains on a separate unmerged branch.
- `08-audits/RINOVYX-EXTERNAL-IDENTITY-SESSION-REVOCATION-AUDIT-038-R0.2.md` — **CURRENT SCOPED INDEPENDENT TECHNICAL AUDIT — PASS WITH OPERATIONAL PRECONDITIONS**; exact reviewed commit `da85ba7ae02310d40dbdab4ed6642e7f222a5961`; PR #156 subsequently merged into isolated review base `security/revocation-038-review-base`, not integrated into PR #143 or `main`.
- `08-audits/RINOVYX-DOCUMENT-STATUS-RECONCILIATION-001.md` — **READ-ONLY STATUS RECONCILIATION**, updated 2026-12-08; confirms R0.5 presence and distinguishes isolated PR #156 remediation from PR #143 integration.

## Reconciliation limits
The 20 initial imported documents were copied from the PR #155 merge snapshot. A read-only branch comparison identified 13 additional RINOVYX-named branches. Only RINOVYX documentation was selectively imported; source code, migrations, tests, workflows and unrelated INFINYX documentation were deliberately excluded. Duplicate copies of shared documents across implementation branches were not re-imported. R0.1 settlement policy and the stale brand asset register are retained under 99-archive with explicit supersession notes in this register. This is a scoped reconciliation of the identified RINOVYX branches, not a claim that every historical repository artifact has been exhaustively inventoried.

## Governance and release boundary
This branch remains separate from `main`. Registration does not authorize source-code changes, PR #143 merge, migrations, infrastructure provisioning, paid services, deployment, release, Provider/Agent activation, real customer data or real financial operations. Each remains subject to its own explicit Founder authorization.
