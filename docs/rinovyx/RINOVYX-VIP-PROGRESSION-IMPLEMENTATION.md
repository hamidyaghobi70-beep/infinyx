# RINOVYX — Seller VIP Progression Implementation Contract

**Scope:** RM10 / V1 seller growth progression  
**Implementation:** `src/subscriptions/rinovyx-vip-progression.ts`  
**Status:** Domain evaluator implemented; policy, persistence, UI and entitlement integration remain gated.

## Levels

The progression order is fixed and sequential:

1. Base
2. VIP 1
3. VIP 2
4. VIP 3
5. VIP 4

The evaluator considers only the immediate next level. It never skips levels.

## Evidence dimensions

A trusted server-side evidence loader must provide:

- Days since verified seller activation.
- Distinct active days in the seller panel.
- Active catalogue product count.
- Seller profile completion percentage.
- Orders handled and fulfilled-order count.
- Compliance state.

Sales revenue or order value is not a progression criterion. Order handling and fulfilment quality are operational-reliability evidence, not a sales-volume contest. Sellers with no orders are not penalized when the configured policy does not require order-handling evidence.

## Policy controls

- All thresholds are supplied through a trusted, versioned server policy.
- Browser input, seller profile fields and model output must never define thresholds or compliance state.
- Missing or malformed policy fails closed as `policy_unconfigured`.
- The evaluator returns unmet requirement identifiers so the seller panel can explain what remains.
- A passing evaluation returns `eligible_for_review`; it is not a promotion.
- Human approval is mandatory until a separately approved and audited automated review policy exists.
- VIP4 is the terminal level.

## Capability and cost boundary

VIP level and Rina feature entitlement are separate concerns. A level must not unlock a capability merely because it appears in a roadmap. Before any level grants additional Rina usage or tools, the capability must exist, pass tenant-isolation and permission tests, and have an explicit cost/quota policy connected to the durable usage ledger.

The base Rina experience remains available under its existing bounded quota. No paid AI provider, new subscription, or production activation is introduced by this progression evaluator.

## Remaining integration gates

1. Implement a trusted evidence loader from verified seller activation, panel activity, catalogue, order and compliance records.
2. Approve and version actual tier thresholds using pilot evidence; the test fixture values are not production policy.
3. Persist current level, review decision, reviewer, evidence snapshot and policy version in an append-only audit trail.
4. Add an authenticated seller-facing progress endpoint and panel display with clear unmet requirements.
5. Connect approved capability entitlements to Rina's existing quota and tool authorization boundary.
6. Add PostgreSQL/RLS, authorization, audit, UI and end-to-end tests before enabling the program.

No migration, deployment, automatic promotion, AI quota increase, paid feature or production activation is authorized by this implementation.
