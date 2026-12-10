# RINOVYX ORDER FINANCIAL OFG-01 IMPLEMENTATION REPORT

- Document ID: `RINOVYX-ORDER-FIN-OFG-01-IMPL-001`
- Revision: `R0.1.0`
- Status: `IMPLEMENTED ON ISOLATED BRANCH — STATIC REVIEW ONLY — TESTS NOT RUN — NOT MERGED`
- Scope: OFG-01 additive immutable order financial snapshot persistence.
- Base commit: `20308264fb8ca147a83486da6d25277b67d607c2`
- Implementation commit inspected: `8ccb66fc767154137fed22f73352565358796019`
- Branch: `feature/rinovyx-ofg-01-financial-snapshot`

## 1. Authorized scope

Founder authorized OFG-01 implementation and separately authorized RLS and least-privilege grants for the newly introduced snapshot table only. This work is isolated from PR #177. PR #177 was not modified, retargeted, merged, or closed.

## 2. Changes

1. Added forward-only migration `047_rinovyx_order_financial_snapshots.cjs`.
2. Added one immutable financial snapshot per tenant/order, with integer minor-unit columns for merchandise subtotal, discount, tax, shipping, other charges, and payable total.
3. Added amount arithmetic, currency, version, and tenant/order integrity constraints.
4. Added database validation that the initial `legacy-subtotal-only-v1` snapshot matches the existing draft order's currency and legacy totals. This version requires discount, tax, shipping, and other-charge components to be zero; no missing pricing data is fabricated.
5. Added database protection requiring a snapshot before a draft order can transition to confirmed.
6. Added append-only update/delete rejection for snapshots.
7. Enabled and forced RLS on the new table only, using `app.tenant_id`; granted `SELECT, INSERT` to `infinyx_app` and explicitly revoked mutation and elevated table privileges.
8. Updated order confirmation to insert the snapshot inside the same authorized tenant transaction before confirmation.
9. Updated order read queries to obtain payable total from the snapshot when one exists, retaining the existing legacy subtotal fallback for historical orders that have not been backfilled.
10. Added migration 047 to the explicit `db:migrate:check` script.

## 3. Deliberate exclusions

- No backfill or access to production/customer data.
- No changes to RLS, grants, roles, or policies on existing tables.
- No worker, scheduler, provider, payment, commission, or suspension activation.
- No cutover, publication, merge, release, or deployment.
- No test, migration, database, or CI workflow was executed by this implementation.

## 4. Verification status

- GitHub readback confirmed the migration, router, and package changes on the isolated branch.
- Static review confirmed the new snapshot table has tenant RLS, immutable mutation guards, and least-privilege app grants.
- Static review confirmed the confirmation path inserts the snapshot before the order status transition, in the same transaction.
- The isolated branch is not configured in the repository's current push-trigger branch lists for CI, Core Engine v1, or RINOVYX Browser E2E. No workflow was manually dispatched.
- Typecheck, build, migration syntax check, PostgreSQL migration, integration tests, and browser tests remain NOT RUN. Their results are therefore unknown.

## 5. Disposition

OFG-01 code changes are present on the isolated implementation branch but remain unverified. Do not merge or cut over. Next required gate is separately authorized non-production verification with synthetic fixtures, including migration application, tenant isolation, snapshot immutability, confirmation atomicity, and regression coverage. OFG-02 pricing-component calculation remains out of scope.
