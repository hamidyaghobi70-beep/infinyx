> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX ORDER FINANCIAL OFG-01 IMPLEMENTATION REPORT

- Document ID: `RINOVYX-ORDER-FIN-OFG-01-IMPL-001`
- Revision: `R0.2.0`
- Status: `IMPLEMENTED AND VERIFIED ON ISOLATED BRANCH — CI SUCCESS — NOT MERGED`
- Scope: OFG-01 additive immutable order financial snapshot persistence.
- Base commit: `20308264fb8ca147a83486da6d25277b67d607c2`
- Verified implementation commit: `8dd1c57baea29a655e5d0e9351d646de0dd5e5f0`
- Implementation branch: `feature/rinovyx-ofg-01-financial-snapshot`
- Verification workflow: [CI run #48444060942](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48444060942)

## 1. Authorized scope

Founder authorized OFG-01 implementation and separately authorized RLS and least-privilege grants for the newly introduced snapshot table only. Implementation and verification were isolated from PR #177. PR #177 was not modified, retargeted, merged, or closed.

## 2. Changes

1. Added forward-only migration `047_rinovyx_order_financial_snapshots.cjs`.
2. Added one immutable financial snapshot per tenant/order, with integer minor-unit columns for merchandise subtotal, discount, tax, shipping, other charges, and payable total.
3. Added amount arithmetic, currency, version, and tenant/order integrity constraints.
4. Added database validation that the initial `legacy-subtotal-only-v1` snapshot matches the existing draft order's currency and legacy totals. This version requires discount, tax, shipping, and other-charge components to be zero; no missing pricing data is fabricated.
5. Added database protection requiring a snapshot before a draft order can transition to confirmed.
6. Added append-only update/delete rejection for snapshots.
7. Enabled and forced RLS on the new table only, using `app.tenant_id`; granted `SELECT, INSERT` to `infinyx_app` and explicitly revoked mutation and elevated table privileges.
8. The snapshot validation trigger uses a fixed `search_path`, `SECURITY DEFINER`, and an explicit equality check between `app.tenant_id` and the new row's `tenant_id` before reading the referenced order. No grants or RLS policies on existing tables were changed.
9. Updated order confirmation to insert the snapshot inside the same authorized tenant transaction before the order status transition.
10. Updated order read queries to obtain payable total from the snapshot when one exists, retaining the existing legacy subtotal fallback for historical orders that have not been backfilled.
11. Added a dedicated PostgreSQL integration test for tenant isolation, least-privilege grants, snapshot immutability, and confirmation guard. Updated existing PostgreSQL order fixtures to create the required snapshot before confirmation.
12. Added migration 047 to the explicit `db:migrate:check` script and added the new test to `test:postgres`.

## 3. Verification evidence

GitHub Actions CI run #48444060942 completed with overall conclusion `success` on commit `8dd1c57baea29a655e5d0e9351d646de0dd5e5f0`.

- Typecheck: passed on Ubuntu, macOS, and Windows matrix.
- Build: passed on Ubuntu, macOS, and Windows matrix.
- PostgreSQL migration syntax validation: passed.
- Full unit/API suite: passed on Node 22 across Ubuntu, macOS, and Windows.
- Security-focused suite: passed on Node 24 across Ubuntu, macOS, and Windows.
- PostgreSQL 16 disposable database: all 47 migrations applied successfully.
- PostgreSQL RLS integration job: passed; all 6 PostgreSQL test files passed, including both new OFG-01 tests.
- Private alpha runtime smoke and process lifecycle tests: passed.
- Keycloak OIDC and PostgreSQL BFF interoperability: passed.
- Dependency security audit: passed.

The first PostgreSQL attempt exposed a missing privilege dependency in the snapshot validator and uncovered legacy test fixtures that confirmed orders without snapshots. The validator was hardened with tenant-context enforcement and a fixed-search-path definer function; test fixtures were updated to follow the new confirmation invariant. The subsequent complete CI run passed.

## 4. Deliberate exclusions

- No production/customer data access or backfill.
- No changes to RLS, grants, roles, or policies on existing tables.
- No worker, scheduler, provider, payment, commission, or suspension activation.
- No cutover, publication, merge, release, or deployment.
- CI used disposable test services and synthetic fixtures only.

## 5. Disposition

OFG-01 implementation and its authorized non-production verification are complete on the isolated branch. The implementation is technically verified for its defined scope, but is not merged and does not authorize production use or financial activation. OFG-02 pricing-component calculation remains out of scope and is the next architecture/implementation work package.
