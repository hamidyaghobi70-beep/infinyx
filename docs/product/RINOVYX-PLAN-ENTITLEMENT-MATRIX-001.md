# RINOVYX — Plan Entitlement Matrix

**Document ID:** RINOVYX-PLAN-ENTITLEMENT-MATRIX-001  
**Revision:** R0.2.0  
**Status:** DRAFT — FOUNDER DESIGN BASELINE APPROVED — NOT APPROVED FOR PUBLICATION OR ACTIVATION  
**Parent architecture:** RINOVYX-HYBRID-REVENUE-ARCH-001 R0.1.0  
**Release:** HOLD

## 1. Purpose

This document proposes how the four subscription plans should package access to RINOVYX capabilities. It separates:
- feature availability;
- usage capacity;
- operational service level;
- commission contract terms.

A plan name is never an authorization grant. The backend must evaluate an effective, server-issued entitlement snapshot for the authenticated store.

## 2. Product evidence boundary

The current MVP roadmap identifies the following P0 workflow capabilities:
- Store profile management;
- product management;
- customer/lead management;
- AI reply suggestions that remain draft-only and require seller approval;
- internal follow-up reminders;
- manual order recording;
- basic reporting.

The roadmap identifies these as P1 candidates:
- CSV import/export;
- team invitations and scoped staff roles;
- product/customer activity timeline;
- improved search, filters, and saved views.

The roadmap explicitly excludes autonomous customer messaging, unreviewed Instagram automation, payment custody, and commission calculation/payout until separately approved.

This matrix does not imply that every capability is already implemented or release-ready. Product readiness and entitlement are separate controls.

## 3. Proposed packaging matrix

| Capability | Basic | Professional | Pro | Business |
|---|---|---|---|---|
| Store profile | Included | Included | Included | Included |
| Products | Included | Included | Included | Included |
| Customers and leads | Included | Included | Included | Included |
| Manual orders | Included | Included | Included | Included |
| Internal follow-ups | Included | Included | Included | Included |
| Basic reporting | Included | Included | Included | Included |
| AI reply suggestion (draft-only) | Included subject to approved usage allowance | Higher allowance | Higher allowance | Contracted allowance |
| CSV import/export | — | Proposed | Included | Included |
| Team invitations and scoped roles | — | — | Proposed | Included |
| Activity timeline | — | — | Proposed | Included |
| Improved search, filters, saved views | Basic search | Included | Included | Included |
| Advanced reporting | — | — | Proposed | Proposed |
| Contracted service/capacity terms | — | — | Optional | Negotiated |

**Interpretation:** This is a proposed commercial packaging model, not a currently published entitlement set. All quotas, service levels, availability commitments, and advanced reporting scope remain undefined. No feature may be advertised as available until its implementation and release evidence exist.

## 4. Capacity dimensions

Use plan-specific quotas only where a measurable product or infrastructure cost exists. Candidate dimensions:
- active products;
- active leads/customers;
- orders recorded per billing period;
- AI suggestion units per billing period;
- team seats;
- data/history retention window;
- export volume;
- support response target (contractual service level, not a software quota).

Every quota must define:
1. exact unit and counting rule;
2. enforcement point;
3. reset window and timezone;
4. behavior at limit (block, warn, or paid overage);
5. treatment of deleted/archived records;
6. whether the limit is shared across stores or members;
7. audit and reporting behavior.

No numeric quota or unlimited allowance is assigned in R0.1.0. Avoid artificial limits on core seller data without a clear cost, abuse, or service-capacity rationale.

## 5. Plan differentiation principles

### Basic
A usable entry plan, not a crippled demo. It should support the complete basic seller workflow: products, leads, internal follow-ups, manual orders, and basic reporting. AI suggestions may have a conservative, clearly disclosed allowance once provider cost controls are approved.

### Professional
For active sellers who need productivity at higher volume. Differentiate through CSV operations, improved discovery/filtering, saved views, and a higher measured usage allowance.

### Pro
For growing shops or small teams. Differentiate through team invitations, scoped roles, activity history, and higher operational capacity, subject to completion of the underlying P1 product work.

### Business
For larger or operationally complex sellers. Differentiate through configurable capacity, team controls, reporting and support commitments, and negotiated commercial terms. Do not promise multi-store management, custom integrations, or enterprise-grade SLAs until separately designed and implemented.

## 6. Commission relationship

Commission is not a plan entitlement.

- A store has a separately versioned Commission Agreement.
- Two stores on the same plan may have different commission terms only when separately approved under an authorized negotiation policy.
- A plan upgrade does not change commission automatically.
- A commission concession must include a reason, eligibility basis, effective period, approver, and immutable agreement version.
- Subscription discounts and commission discounts are distinct commercial instruments.

## 7. Runtime enforcement

- The UI may display plan labels, but API authorization must use a trusted server-side entitlement snapshot.
- Missing subscription, inactive/expired subscription, missing entitlement set, invalid effective period, or unknown feature key fails closed.
- The backend checks entitlements at every protected operation; hiding a UI control is not authorization.
- Entitlement snapshots are immutable and reference the exact plan and entitlement-set versions.
- Caching must have a bounded lifetime and be invalidated on subscription or entitlement state changes.
- Emergency restriction must be auditable and distinct from commission-debt suspension.
- Do not grant access based only on `plan_code`, request headers, local storage, JWT custom fields without a trusted issuer contract, or client-submitted feature lists.

## 8. Decisions required before publication

1. Confirm the feature matrix and which features belong in each paid tier.
2. Decide AI allowance and cost-control behavior per plan.
3. Set quota units and numeric values from observed pilot usage and infrastructure cost.
4. Decide whether CSV and team features are paid add-ons or tier inclusions.
5. Define support commitments for Business without promising unstaffed SLAs.
6. Confirm whether Business may include multi-store or multiple workspaces.
7. Define plan change proration, upgrade timing, downgrade timing, and retained-data behavior.
8. Define grace and read-only recovery access after subscription lapse.

## 9. Explicit non-authorization

This matrix does not authorize pricing, quotas, paid feature activation, database migrations, provider connection, payment collection, commission rate changes, role/grant changes, deployment, or release.

**Decision state:** Proposed packaging only. All plan versions remain unpublished and non-purchasable.


## 10. Founder pricing decision addendum — R0.2.0

**Decision record:** Founder approved the proposed price anchors as the design baseline. Publication and activation explicitly require separate authorization.

### 10.1 Monthly price anchors

| Plan | Monthly design price |
|---|---:|
| Basic | 299,000 toman |
| Professional | 699,000 toman |
| Pro | 1,490,000 toman |
| Business | From 3,900,000 toman; contract-based |

These are not published or purchasable prices.

### 10.2 Billing-period discount design

- Monthly: 0%
- Quarterly: 5%
- Semiannual: 10%
- Annual: 15%

Calculated totals and the corresponding effective monthly revenue must be taken from `RINOVYX-PRICING-AND-QUOTA-POLICY-001`. Economic validation remains required before publication.

### 10.3 Preliminary capacity proposal

| Dimension | Basic | Professional | Pro | Business |
|---|---:|---:|---:|---|
| Stores/workspaces | 1 | 1 | 1 | Contracted |
| Concurrent seats | 1 | 3 | 10 | Contracted |
| Active products | 100 | 500 | 2,000 | Contracted |
| Active customers/leads | 500 | 3,000 | 15,000 | Contracted |
| AI credits/month | 250 | 800 | 2,000 | Contracted |

These are proposed planning values only. They are not configured, enforced, or promised to customers. AI credits require provider-specific cost coefficients and measured pilot validation.

### 10.4 Economic guardrails

Initial internal targets are AI direct cost <= 8% of net subscription revenue and total variable service cost <= 25%, with contribution margin >= 75% before fixed overhead and tax. Budgets must be calculated after discounts; annual-discount effective monthly revenue is 85% of list price. These are targets, not verified actual margins.

### 10.5 Decision-state correction

The following are now decided for design purposes: monthly price anchors and discount schedule. The following remain open: provider cost coefficients, final numeric quota commitments, Business scope, trial eligibility, proration, grace/retry rules, cancellation/refund policy, tax/invoice treatment, legal seller/jurisdiction, and final feature readiness.

The detailed commercial baseline is maintained in `docs/product/RINOVYX-PRICING-AND-QUOTA-POLICY-001.md`. This addendum supersedes earlier statements in this matrix that pricing itself remains wholly undecided.

**Authorization boundary:** design approval only. No publication, purchase, collection, production configuration, deployment, or release is authorized.



## Commercial baseline clarification (R0.2.1)

The four plan price anchors and billing-period discount proposal are approved by Founder for design use only, as recorded in RINOVYX-PRICING-AND-QUOTA-POLICY-001. This does not publish or activate plans. Preliminary numeric quotas in the pricing policy are planning assumptions only and do not replace product-readiness evidence.

Earlier statements that all prices and billing intervals are wholly undecided are superseded only for the approved design anchors and discount schedule. Final quota commitments, feature availability, tax treatment, legal terms, provider costs, proration, grace period and refund rules remain open. A plan entitlement must never grant a feature that is not independently implemented, secured, tested and released.

The FIN-001 through FIN-010 documents define the financial domain, billing, metering, payment, ledger, security and verification boundaries. They remain DRAFT and do not authorize implementation or activation.
